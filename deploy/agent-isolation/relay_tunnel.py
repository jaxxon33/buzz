"""Bounded opaque stream forwarding to one operator-selected destination."""
import os
import selectors
import socket
import socketserver
import threading


def _connect_target(target, timeout=10):
    if isinstance(target, str):
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        sock.settimeout(timeout)
        try:
            sock.connect(target)
            return sock
        except BaseException:
            sock.close()
            raise
    return socket.create_connection(target, timeout=timeout)


class _TunnelBase:
    daemon_threads = True
    block_on_close = False

    def __init__(self, bind, target):
        self.target = target
        self.slots = threading.BoundedSemaphore(16)
        super().__init__(bind, _Connection)

    def process_request(self, request, address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, address):
        try:
            super().process_request_thread(request, address)
        finally:
            self.slots.release()

    def handle_error(self, request, client_address):
        # Expected disconnects must not log any payload or credential material.
        pass


class Tunnel(_TunnelBase, socketserver.ThreadingTCPServer):
    allow_reuse_address = True

    def start(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()
        return self.server_address[1]


class UnixTunnel(_TunnelBase, socketserver.ThreadingUnixStreamServer):
    def __init__(self, bind_path, target):
        self.bind_path = str(bind_path)
        try:
            os.unlink(self.bind_path)
        except FileNotFoundError:
            pass
        super().__init__(self.bind_path, target)
        # Socket lives inside a per-container private bind-mounted directory.
        # Allowing the container's unprivileged UID to connect keeps the mount
        # kernel-isolated to that single container without exposing docker0.
        os.chmod(self.bind_path, 0o666)

    def start(self):
        threading.Thread(target=self.serve_forever, daemon=True).start()
        return self.bind_path

    def server_close(self):
        try:
            super().server_close()
        finally:
            try:
                os.unlink(self.bind_path)
            except FileNotFoundError:
                pass


class _Connection(socketserver.BaseRequestHandler):
    def handle(self):
        try:
            with _connect_target(self.server.target, timeout=10) as upstream:
                self.request.settimeout(10)
                upstream.settimeout(10)
                with selectors.DefaultSelector() as ready:
                    ready.register(self.request, selectors.EVENT_READ, upstream)
                    ready.register(upstream, selectors.EVENT_READ, self.request)
                    while True:
                        events = ready.select(timeout=1200)
                        if not events:
                            return
                        for key, _ in events:
                            data = key.fileobj.recv(65536)
                            if not data:
                                return
                            key.data.sendall(data)
        except OSError:
            return
