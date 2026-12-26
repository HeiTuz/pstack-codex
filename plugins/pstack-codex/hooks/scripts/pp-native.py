"""Best-effort Persistent mode for the exact local Codex turn submitting $pp."""

from hashlib import sha256
import json
import os
from pathlib import Path
import re
import stat
import sys
from time import monotonic
from uuid import UUID


class Unavailable(Exception):
    pass


def control_socket():
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    socket = home / "app-server-control" / "app-server-control.sock"
    if not home.is_absolute() or not socket.is_socket():
        raise Unavailable
    for item in (socket.parent, socket.resolve().parent, socket.resolve()):
        info = item.stat()
        if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) & 0o077:
            raise Unavailable
    return str(socket)


class Client:
    def __init__(self, ws):
        self.ws = ws
        self.sequence = 0
        self.deadline = monotonic() + 0.7
        self.call("initialize", {"clientInfo": {"name": "pstack_pp", "version": "1"},
                                 "capabilities": {"experimentalApi": True}})
        self.send({"method": "initialized", "params": {}})

    def send(self, request):
        self.ws.send(json.dumps({"jsonrpc": "2.0", **request}))

    def call(self, method, params):
        self.sequence += 1
        if monotonic() >= self.deadline:
            raise Unavailable
        self.send({"id": self.sequence, "method": method, "params": params})
        while self.deadline > monotonic():
            response = json.loads(self.ws.recv(timeout=self.deadline - monotonic()))
            if "method" in response:
                if "id" in response:
                    raise Unavailable
                continue
            if response.get("id") == self.sequence:
                if response.get("error") or "result" not in response:
                    raise Unavailable
                return response["result"]
        raise Unavailable


def update(call, request):
    thread_id, turn_id = request["session_id"], request["turn_id"]
    if any(str(UUID(value)) != value for value in (thread_id, turn_id)):
        raise Unavailable
    target = {"threadId": thread_id}

    def read():
        thread = call("thread/read", {**target, "includeTurns": False})["thread"]
        if (thread["id"] != thread_id or thread["sessionId"] != thread_id or
                thread.get("parentThreadId") or thread["cwd"] != request["cwd"] or
                thread["status"]["type"] != "active" or not thread["model"] or not thread["modelProvider"]):
            raise Unavailable
        return thread["modelProvider"], thread["model"], thread["reasoningEffort"]

    def verify_turn():
        turns = call("thread/turns/list", {**target, "itemsView": "notLoaded",
                                          "sortDirection": "desc", "limit": 1})["data"]
        if len(turns) != 1 or turns[0]["id"] != turn_id or turns[0]["status"] != "inProgress":
            raise Unavailable

    provider, model, effort = read()
    verify_turn()
    fingerprint = sha256(json.dumps([provider, model]).encode()).hexdigest()
    restore = request.get("restore")
    expected = request.get("expected")
    previous = {"modelFingerprint": fingerprint, "effort": effort}
    if restore is not None:
        if effort != "persistent" or restore["modelFingerprint"] != fingerprint:
            return {"status": "preserved"}
        desired = restore["effort"]
    elif expected is not None and previous != expected:
        return {"status": "preserved"}
    elif effort == "persistent":
        return {"status": "already"}
    else:
        desired = "persistent"

    models = call("model/list", {"modelProvider": provider, "limit": 100})["data"]
    allowed = {e["reasoningEffort"] for m in models if m["model"] == model
               for e in m["supportedReasoningEfforts"]}
    if (desired == effort or desired not in allowed or effort not in allowed or
            not re.fullmatch(r"[a-z0-9_-]{1,32}", effort)):
        raise Unavailable

    # Only the second request may write, after Node has saved the verified prior setting.
    if restore is None and expected is None:
        return {"status": "ready", "restore": previous}
    if read() != (provider, model, effort):
        raise Unavailable
    verify_turn()
    call("thread/settings/update", {**target, "effort": desired})
    if read() != (provider, model, desired):
        raise Unavailable
    if restore is not None:
        return {"status": "restored"}

    # A compatible host can also change later steps. A captured request never changes.
    try:
        call("turn/settings/update", {**target, "turnId": turn_id, "effort": desired})
    except (Unavailable, TimeoutError, OSError):
        pass
    return {"status": "updated"}


def main():
    request = json.load(sys.stdin)
    path = control_socket()
    from websockets.sync.client import unix_connect
    with unix_connect(path=path, uri="ws://localhost/", open_timeout=0.2, close_timeout=0.05,
                      compression=None, max_size=8 * 1024 * 1024) as ws:
        return update(Client(ws).call, request)


if __name__ == "__main__":
    try:
        result = main()
    except Exception:
        # Missing client, old protocol, unavailable socket or failed verification.
        # Do not pass server errors, thread details or credentials into model context.
        result = {"status": "unavailable"}
    print(json.dumps(result))
