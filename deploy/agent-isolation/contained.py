"""Run the harness with an opaque local relay hop; all children stay unprivileged."""
from contextlib import ExitStack
import json
import os
import signal
import subprocess

from relay_tunnel import Tunnel


def _parse_target(raw):
    value = json.loads(raw)
    if isinstance(value, str):
        return value
    host, port = value
    return (host, int(port))


def main():
    setting = os.environ.pop("BUZZ_PILOT_RELAY_TARGET", None)
    if not setting:
        os.execv("/opt/buzz/bin/buzz-acp", ["buzz-acp"])
    relay_target = _parse_target(setting)
    with ExitStack() as cleanup:
        tunnel = cleanup.enter_context(Tunnel(("127.0.0.1", 443), relay_target))
        tunnel.start()
        cleanup.callback(tunnel.shutdown)
        model_setting = os.environ.pop("BUZZ_PILOT_MODEL_TARGET", None)
        if model_setting:
            model_target = _parse_target(model_setting)
            model_tunnel = cleanup.enter_context(Tunnel(("127.0.0.1", 8100), model_target))
            model_tunnel.start()
            cleanup.callback(model_tunnel.shutdown)
        child = subprocess.Popen(["/opt/buzz/bin/buzz-acp"])
        signal.signal(signal.SIGTERM, lambda *_: child.terminate())
        signal.signal(signal.SIGINT, lambda *_: child.terminate())
        return child.wait()


if __name__ == "__main__":
    raise SystemExit(main())
