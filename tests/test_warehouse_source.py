"""Fully offline checks for the optional local warehouse source."""
from http.client import HTTPMessage
from io import BytesIO
import json
import unittest
from unittest.mock import patch

import warehouse_source as source


def frame(seq, clock=None, *, paused=False, faults=(10,)):
    return dict(seq=seq, time=seq/20 if clock is None else clock, paused=paused, speed=1,
                cranes=[dict(id=i, cycles=i+1, x=0, z=0, lift=1, fork=0, vx=0, vy=0,
                             stored=False, loaded=True, phase="to_rack", fault=i in faults,
                             level=3, side=-1, bay=7) for i in range(1, 15)])


class Response(BytesIO):
    def __init__(self, body, media="application/json", status=200):
        super().__init__(body)
        self.headers = HTTPMessage()
        self.headers["Content-Type"] = media + "; charset=utf-8"
        self.status = status

    def read1(self, n):
        # Force the event field and the JSON document to span multiple reads.
        return self.read(min(n, 231))


def health(name="warehouse-ros2", connected=True):
    return Response(json.dumps(dict(name=name, connected=connected)).encode())


def stream(*frames):
    events = b"retry: 1000\n\n" + b"".join(
        b"data: " + json.dumps(f).encode() + b"\n\n" for f in frames)
    return Response(events, "text/event-stream")


class WarehouseTests(unittest.TestCase):
    def setUp(self):
        source._HISTORY.clear()
        self.addCleanup(source._HISTORY.clear)
        mocked = patch.object(source, "HTTPConnection", autospec=True)
        self.http = mocked.start()
        self.addCleanup(mocked.stop)
        self.conn = self.http.return_value
        self.conn.getresponse.side_effect = AssertionError("missing offline HTTP fixture")

    def get(self, *responses):
        self.conn.getresponse.side_effect = responses
        return source.snapshot()

    def unknown(self, data):
        self.assertEqual(data["status"], "unavailable")
        self.assertTrue(data["note"])
        self.assertEqual(len(data["nodes"]), 7)
        self.assertTrue(all(n["value"] is None and n["history"] == [] for n in data["nodes"]))

    def test_read_only_local_source_and_pairing(self):
        report = self.get(health(), stream(frame(10), frame(11, faults=(1, 2, 10))))
        self.assertEqual(report["status"], "connected")
        self.assertEqual([n["value"] for n in report["nodes"]], [2, 0, 0, 0, 1, 0, 0])
        node = report["nodes"][4]
        self.assertEqual(node["name"], "크레인 09·10")
        self.assertIn("10호기 장애 / 하역 11회", node["detail"])
        self.assertEqual(node["history"], [1])
        self.assertEqual((node["warn"], node["critical"]), (1, 2))
        for call in self.http.call_args_list:
            self.assertEqual(call.args, ("127.0.0.1", 47832))
            self.assertGreater(call.kwargs["timeout"], 0)
            self.assertLessEqual(call.kwargs["timeout"], 0.8)
        self.assertEqual([c.args for c in self.conn.request.call_args_list],
                         [("GET", "/api/health"), ("GET", "/api/stream")])
        self.assertEqual(self.conn.close.call_count, 2)

    def test_pause_and_repeated_frames(self):
        a, b = frame(10, 6, paused=True), frame(11, 6, paused=True)
        data = self.get(health(), stream(a, b))
        self.assertEqual(data["status"], "paused")
        self.assertIn("일시 정지", data["note"])
        self.unknown(self.get(health(), stream(a, b)))
        self.unknown(self.get(health(), stream(a, b)))
        for frames in ((a,), (a, a), (b, a), (frame(9, 7), frame(10, 7))):
            self.unknown(self.get(health(), stream(*frames)))

    def test_history_limit_and_restart(self):
        for i in range(34):
            n = 100 + 2*i
            data = self.get(health(), stream(frame(n), frame(n+1)))
        self.assertEqual(data["nodes"][4]["history"], [1]*30)
        active = self.get(health(), stream(frame(1), frame(2, faults=())))
        self.assertEqual(active["nodes"][4]["history"], [0])
        self.unknown(self.get(health(connected=False)))
        resumed = self.get(health(), stream(frame(21), frame(22)))
        self.assertEqual(resumed["nodes"][4]["history"], [1])

    def test_invalid_source_or_disconnected(self):
        for response in (Response(b"", status=301), Response(b"bad"), health("other"),
                         Response(b" "*1200), health(connected=1), health(connected=False),
                         TimeoutError(), ConnectionRefusedError()):
            self.unknown(self.get(response))
        self.assertTrue(all(c.args == ("GET", "/api/health") for c in self.conn.request.call_args_list))
        for response in (Response(b""), Response(b"", "text/event-stream", 302),
                         Response(b"data: {\n\n", "text/event-stream"),
                         Response(b"x"*70000, "text/event-stream"), TimeoutError()):
            self.unknown(self.get(health(), response))

    def test_malformed_states_never_assumed_healthy(self):
        for edit in (dict(id=2), dict(fault=1), dict(cycles=-1), dict(phase="missing"),
                     dict(cycles=True), dict(bay=64), dict(lift=float("nan"))):
            bad = frame(2)
            bad["cranes"][0].update(edit)
            self.unknown(self.get(health(), stream(frame(1), bad)))
        for edit in (dict(seq=True), dict(paused=0), dict(cranes=[]), dict(time=-1),
                     dict(speed=False), dict(time=float("inf"))):
            self.unknown(self.get(health(), stream(frame(1), dict(frame(2), **edit))))


if __name__ == "__main__":
    unittest.main()
