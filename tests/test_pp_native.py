import json
import os
from pathlib import Path
import runpy
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from uuid import uuid4


HELPER = Path(__file__).resolve().parents[1] / "plugins/pstack-codex/hooks/scripts/pp-native.py"
NATIVE = runpy.run_path(str(HELPER))
Unavailable = NATIVE["Unavailable"]
update = NATIVE["update"]


class Server:
    def __init__(self):
        self.tid, self.turn = str(uuid4()), str(uuid4())
        self.request = {"session_id": self.tid, "turn_id": self.turn, "cwd": "/work"}
        self.thread = {"id": self.tid, "sessionId": self.tid, "parentThreadId": None, "cwd": "/work",
                       "status": {"type": "active"}, "model": "test", "modelProvider": "test-provider",
                       "reasoningEffort": "low"}
        self.active = {"id": self.turn, "status": "inProgress"}
        self.efforts = ["low", "high", "persistent"]
        self.writes = []
        self.apply = True
        self.live_switch = False

    def call(self, method, params):
        if method == "thread/read":
            assert params == {"threadId": self.tid, "includeTurns": False}
            return {"thread": self.thread.copy()}
        if method == "thread/turns/list":
            assert params == {"threadId": self.tid, "itemsView": "notLoaded", "limit": 1, "sortDirection": "desc"}
            return {"data": [self.active]}
        if method == "model/list":
            assert params["modelProvider"] == self.thread["modelProvider"]
            return {"data": [{"model": "test", "supportedReasoningEfforts": [
                {"reasoningEffort": e} for e in self.efforts]}]}
        if method == "thread/settings/update":
            self.writes.append(params)
            if self.apply:
                self.thread["reasoningEffort"] = params["effort"]
            return {}
        if method == "turn/settings/update":
            if not self.live_switch:
                raise Unavailable
            self.writes.append(params)
            return {"status": "applied"}
        raise AssertionError(method)


class Persistent(unittest.TestCase):
    def test_update_verifies_future_effort_and_restore_keeps_other_settings(self):
        server = Server()
        result = update(server.call, server.request)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(server.writes, [])
        self.assertEqual(result["restore"]["effort"], "low")
        self.assertNotIn(server.tid, json.dumps(result))
        self.assertEqual(update(server.call, dict(server.request, expected=result["restore"])), {"status": "updated"})
        self.assertEqual(update(server.call, server.request), {"status": "already"})
        self.assertEqual(server.writes, [{"threadId": server.tid, "effort": "persistent"}])
        restored = update(server.call, dict(server.request, restore=result["restore"]))
        self.assertEqual(restored, {"status": "restored"})
        self.assertEqual(server.writes[-1], {"threadId": server.tid, "effort": "low"})

    def test_supported_live_step_is_limited_to_the_same_turn(self):
        server = Server()
        server.live_switch = True
        prior = update(server.call, server.request)["restore"]
        self.assertEqual(update(server.call, dict(server.request, expected=prior))["status"], "updated")
        self.assertEqual(server.writes[1], {"threadId": server.tid, "turnId": server.turn, "effort": "persistent"})
        self.assertEqual(update(server.call, dict(server.request, restore=prior))["status"], "restored")
        self.assertEqual(len(server.writes), 3)
        self.assertNotIn("turnId", server.writes[-1])

    def test_manual_changes_win(self):
        for value in ({"model": "new-model"}, {"modelProvider": "changed"}, {"reasoningEffort": "high"}):
            server = Server()
            original = update(server.call, server.request)["restore"]
            update(server.call, dict(server.request, expected=original))
            server.thread.update(value)
            self.assertEqual(update(server.call, dict(server.request, restore=original))["status"], "preserved")
            self.assertEqual(len(server.writes), 1)

    def test_other_servers_threads_turns_and_models_do_not_mutate(self):
        for item in ({"sessionId": str(uuid4())}, {"id": str(uuid4())}, {"parentThreadId": str(uuid4())},
                     {"cwd": "/somewhere"}, {"status": {"type": "notLoaded"}}, {"status": {"type": "idle"}},
                     {"model": "different"}, {"reasoningEffort": "unknown"}):
            with self.subTest(item=item):
                server = Server()
                server.thread.update(item)
                with self.assertRaises(Unavailable):
                    update(server.call, server.request)
                self.assertEqual(server.writes, [])
        for item in ({"id": str(uuid4())}, {"status": "completed"}):
            server = Server()
            server.active.update(item)
            with self.assertRaises(Unavailable):
                update(server.call, server.request)
            self.assertEqual(server.writes, [])
        server = Server()
        server.efforts = ["low"]
        with self.assertRaises(Unavailable):
            update(server.call, server.request)
        self.assertEqual(server.writes, [])

    def test_race_and_failed_readback_never_report_success(self):
        server = Server()
        original = update(server.call, server.request)["restore"]

        def change(method, params):
            if method == "model/list":
                server.thread["reasoningEffort"] = "high"
            return server.call(method, params)

        with self.assertRaises(Unavailable):
            update(change, dict(server.request, expected=original))
        self.assertFalse(server.writes)
        self.assertEqual(update(server.call, dict(server.request, expected=original)), {"status": "preserved"})
        self.assertFalse(server.writes)
        server.thread["reasoningEffort"] = "low"
        server.apply = False
        with self.assertRaises(Unavailable):
            update(server.call, dict(server.request, expected=original))
        self.assertEqual(len(server.writes), 1)

    def test_provider_change_before_write_is_detected(self):
        server = Server()
        previous = update(server.call, server.request)["restore"]
        server.thread["modelProvider"] = "other"
        self.assertEqual(update(server.call, dict(server.request, expected=previous)), {"status": "preserved"})
        self.assertFalse(server.writes)

    def test_missing_socket_has_no_side_effect_or_sensitive_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = subprocess.run([sys.executable, "-I", "-B", str(HELPER)], cwd=tmp,
                                    input=json.dumps(Server().request), capture_output=True, text=True,
                                    env=dict(os.environ, CODEX_HOME=tmp), check=True)
            self.assertEqual(json.loads(result.stdout), {"status": "unavailable"})
            self.assertFalse(result.stderr)
            self.assertFalse(list(Path(tmp).iterdir()))

    @unittest.skipUnless(hasattr(socket, "AF_UNIX") and hasattr(os, "getuid"), "Unix control socket")
    def test_socket_must_be_private_and_owned(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as tmp, patch.dict(os.environ, CODEX_HOME=tmp):
            folder = Path(tmp) / "app-server-control"
            folder.mkdir(mode=0o700)
            path = folder / "app-server-control.sock"
            with socket.socket(socket.AF_UNIX) as sock:
                sock.bind(str(path))
                path.chmod(0o600)
                self.assertEqual(NATIVE["control_socket"](), str(path))
                for insecure in (path, folder):
                    original = insecure.stat().st_mode
                    insecure.chmod(0o777)
                    with self.assertRaises(Unavailable):
                        NATIVE["control_socket"]()
                    insecure.chmod(original)
