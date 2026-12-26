"""Bounded opaque stream forwarding to one operator-selected destination."""
import os
import selectors
import socket
import socketserver
import struct
import threading

_POSIX_ACL_XATTR = "system.posix_acl_access"
_ACL_VERSION = 2
_ACL_USER_OBJ = 0x01
_ACL_USER = 0x02
_ACL_GROUP_OBJ = 0x04
_ACL_MASK = 0x10
_ACL_OTHER = 0x20
_ACL_UNDEFINED_ID = 0xFFFFFFFF


def set_uid_acl(path, uid, owner_perm, uid_perm):
    """Grant a single peer UID access while keeping group and other bits at zero."""
    entries = (
        (_ACL_USER_OBJ, owner_perm, _ACL_UNDEFINED_ID),
        (_ACL_USER, uid_perm, int(uid)),
        (_ACL_GROUP_OBJ, 0, _ACL_UNDEFINED_ID),
        (_ACL_MASK, uid_perm, _ACL_UNDEFINED_ID),
        (_ACL_OTHER, 0, _ACL_UNDEFINED_ID),
    )
    blob = struct.pack("<I", _ACL_VERSION) + b"".join(
        struct.pack("<HHI", tag, perm, qualifier) for tag, perm, qualifier in entries
    )
    os.setxattr(str(path), _POSIX_ACL_XATTR, blob)


def _peer_uid(sock):
    creds = sock.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, struct.calcsize("3i"))
    _pid, uid, _gid = struct.unpack("3i", creds)
    return uid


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
    def __init__(self, bind_path, target, allowed_uid=None):
        self.bind_path = str(bind_path)
        self.allowed_uid = os.getuid() if allowed_uid is None else int(allowed_uid)
        try:
            os.unlink(self.bind_path)
        except FileNotFoundError:
            pass
        super().__init__(self.bind_path, target)

    def server_bind(self):
        super().server_bind()
        os.chmod(self.bind_path, 0o600)
        if self.allowed_uid != os.getuid():
            set_uid_acl(self.bind_path, self.allowed_uid, 6, 6)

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
            allowed_uid = getattr(self.server, "allowed_uid", None)
            if allowed_uid is not None and _peer_uid(self.request) != allowed_uid:
                return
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
