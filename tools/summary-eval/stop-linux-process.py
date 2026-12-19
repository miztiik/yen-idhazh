"""Signal and wait for one Linux process through the same kernel descriptor."""

import os
import select
import signal
import sys
from contextlib import suppress


def stop_process(pid: int, grace_ms: int, forced_ms: int) -> bool:
    if sys.platform != "linux" or pid <= 1 or min(grace_ms, forced_ms) <= 0:
        return False
    try:
        descriptor = os.pidfd_open(pid)
    except ProcessLookupError:
        return True
    try:
        with suppress(ProcessLookupError):
            signal.pidfd_send_signal(descriptor, signal.SIGTERM)
        if select.select([descriptor], [], [], grace_ms / 1000)[0]:
            return True
        with suppress(ProcessLookupError):
            signal.pidfd_send_signal(descriptor, signal.SIGKILL)
        return bool(select.select([descriptor], [], [], forced_ms / 1000)[0])
    finally:
        os.close(descriptor)


if __name__ == "__main__":
    pid_arg, grace_arg, forced_arg = sys.argv[1:]
    raise SystemExit(0 if stop_process(int(pid_arg), int(grace_arg), int(forced_arg)) else 1)
