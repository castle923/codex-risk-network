"""Offline risk evaluation and loopback HTTP regression tests."""
import json
from http.client import HTTPConnection
from pathlib import Path
import sys
from threading import Thread
import unittest
from unittest.mock import patch

if __name__ == "__main__" and not __package__:
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import risk_agent
import server


def network(values=(0,) * 7):
    return dict(name="직접 입력", nodes=[
        dict(id=i, name=f"노드 {i}", metric="지연", unit="초", value=value,
             warn=10, critical=20, dependsOn=[])
        for i, value in enumerate(values, 1)
    ])


class RiskAgentTests(unittest.TestCase):
    def test_default_and_archived_pages_use_separate_assets(self):
        page = server.ASSETS["/"].read_text(encoding="utf-8-sig")
        self.assertIn("Codex Risk Network", page)
        self.assertIn("위험 관리 에이전트", page)
        self.assertIn("risk-app.js", page)
        self.assertNotIn("USDT", page)
        self.assertIn("Codex Alpha Engine", server.ASSETS["/alpha"].read_text(encoding="utf8"))
        for asset in ("/risk.css", "/risk-orb.js", "/risk-app.js", "/vendor/risk-icons.js"):
            self.assertTrue(server.ASSETS[asset].is_file())

    def test_saved_example_review_follows_only_matching_inputs(self):
        initial = server.evaluate_network({"mode": "demo"})
        review = initial["review"]
        self.assertIsNotNone(review)
        self.assertEqual([a["id"] for a in review["advice"]], list(range(1, 8)))
        snapshot = json.loads(json.dumps(initial["report"]))
        snapshot["codexReview"] = {"summary": "untrusted"}
        self.assertEqual(server.evaluate_network(dict(mode="import", data=snapshot))["review"], review)
        snapshot["nodes"][2]["value"] = 42
        fresh = server.evaluate_network(dict(mode="import", data=snapshot))
        self.assertIsNone(fresh["review"])
        self.assertEqual(fresh["report"]["nodes"][2]["score"], 4)

    def test_rating_thresholds_and_saturation(self):
        cases = [
            (None, "unknown", None), (0, "normal", 0), (9.99, "normal", 39),
            (10, "warning", 40), (19.99, "warning", 74), (20, "critical", 75),
            (39.99, "critical", 99), (40, "critical", 100), (1000, "critical", 100),
        ]
        for value, severity, score in cases:
            with self.subTest(value=value):
                self.assertEqual(risk_agent.rating(value, 10, 20), (severity, score))

    def test_priority_then_score_then_dependents_then_id(self):
        data = network([10, 20, None, 19, 40, 10, 10])
        data["nodes"][3]["dependsOn"] = [7]
        data["nodes"].reverse()
        report = risk_agent.assess(data)
        self.assertEqual(report["ranking"], [5, 2, 3, 4, 7, 1, 6])
        self.assertEqual(report["counts"], dict(normal=0, warning=4, critical=2, unknown=1))

    def test_missing_is_not_zero_or_last_observation(self):
        data = network([None] * 7)
        del data["nodes"][0]["value"]
        data["nodes"][1]["history"] = [20]
        report = risk_agent.assess(data)
        self.assertEqual(report["counts"]["unknown"], 7)
        self.assertEqual(report["trend"][-1], dict(severity="unknown", score=None))
        for node in report["nodes"]:
            self.assertIsNone(node["value"])
            self.assertIsNone(node["score"])
            self.assertEqual(node["streak"], 0)
        data["nodes"][0]["value"] = 0
        report = risk_agent.assess(data)
        self.assertEqual(report["counts"]["normal"], 1)
        self.assertEqual(report["trend"][-1], dict(severity="normal", score=0))

    def test_missing_current_sample_shifts_previous_events_and_trend(self):
        data = network()
        data["nodes"][0].update(value=None, history=[4, 20], action="과거 관측 안내")
        report = risk_agent.assess(data)
        self.assertEqual(report["events"], [
            dict(id=1, ago=0, severity="unknown", value=None),
            dict(id=1, ago=1, severity="critical", value=20),
        ])
        self.assertEqual([t["score"] for t in report["trend"]], [16, 75, 0])
        self.assertNotEqual(report["nodes"][0]["recommendation"], "과거 관측 안내")
        data["nodes"][0]["history"] = list(range(30))
        report = risk_agent.assess(data)
        self.assertEqual(len(report["trend"]), 30)
        self.assertEqual(report["trend"][0], dict(severity="normal", score=4))

    def test_cycle_and_multiple_paths_count_each_dependent_once(self):
        data = network()
        for node, deps in zip(data["nodes"], [[2], [3], [1], [1, 2], [4], [], []]):
            node["dependsOn"] = deps
        nodes = risk_agent.assess(data)["nodes"]
        self.assertEqual(nodes[0]["affected"], [2, 3, 4, 5])
        self.assertEqual(nodes[2]["affected"], [1, 2, 4, 5])
        self.assertEqual(nodes[3]["affected"], [5])
        self.assertEqual(nodes[4]["affected"], [])

    def test_history_alignment_transitions_and_streak(self):
        data = network()
        data["nodes"][0].update(history=[0, 10, 20, 22], value=22)
        data["nodes"][1].update(history=[40], value=0)
        result = risk_agent.assess(data)
        self.assertEqual([t["score"] for t in result["trend"]], [0, 40, 100, 77])
        self.assertEqual(result["nodes"][0]["streak"], 2)
        self.assertEqual(result["nodes"][1]["history"], [40, 0])
        self.assertEqual([e["ago"] for e in result["events"]], [0, 1, 1, 2])
        self.assertEqual(result["events"][0], dict(id=2, ago=0, severity="normal", value=0))
        data["nodes"][0].update(history=list(range(30)), value=30)
        self.assertEqual(risk_agent.assess(data)["nodes"][0]["history"], list(range(1, 31)))

    def test_invalid_nodes(self):
        for key, value in [
            ("value", True), ("value", "1"), ("value", -1), ("value", 1_000_000_001),
            ("value", float("nan")), ("critical", float("inf")), ("warn", 0),
            ("warn", 20), ("warn", 21), ("history", [0] * 31), ("history", [None]),
            ("id", True), ("id", 2), ("id", 8), ("name", "  "), ("name", "노드 2"),
            ("metric", "줄\n바꿈"), ("dependsOn", [1]), ("dependsOn", [2, 2]),
            ("dependsOn", [True]), ("dependsOn", [8]), ("dependsOn", "2"),
        ]:
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                data = network()
                data["nodes"][0][key] = value
                risk_agent.assess(data)

    def test_demo_prefix_and_final_snapshot(self):
        full = risk_agent.assess(risk_agent.demo())
        self.assertEqual(full["ranking"], [3, 4, 2, 1, 5, 7, 6])
        self.assertEqual([n["score"] for n in full["nodes"]], [21, 55, 79, 56, 16, 8, 13])
        self.assertEqual(full["nodes"][2]["streak"], 8)
        for step in (1, 15, 21, 22, 30):
            with self.subTest(step=step):
                snap = risk_agent.assess(risk_agent.demo(step))
                self.assertEqual(snap["trend"], full["trend"][:step])
                for node, original in zip(snap["nodes"], full["nodes"]):
                    self.assertEqual(node["history"], original["history"][:step])
                    self.assertEqual(node["value"], original["history"][step - 1])


class RiskServerTests(unittest.TestCase):
    def setUp(self):
        lookup = patch.object(server.risk_review, "latest", return_value=None)
        self.latest = lookup.start()
        self.addCleanup(lookup.stop)

    def test_reject_invalid_requests(self):
        invalid = [None, [], {}, {"mode": "other"}, {"mode": "import", "data": []},
                   {"mode": "custom", "data": network([1] * 6)},
                   {"mode": "custom", "data": network([1] * 8)}]
        invalid.extend(dict(mode="demo", step=x) for x in (True, 0, 31, 1.5, "3", None))
        for payload in invalid:
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                server.evaluate_network(payload)
        self.latest.assert_not_called()

    def test_custom_forces_manual_source(self):
        data = dict(network([20, 10, 0, 0, 0, 0, 0]), source="demo", status="sample")
        result = server.evaluate_network(dict(mode="custom", data=data))
        self.assertEqual(result["mode"], "custom")
        report = result["report"]
        self.assertEqual((report["source"], report["status"]), ("custom", "manual"))
        self.assertEqual(report["counts"], dict(normal=5, warning=1, critical=1, unknown=0))
        self.latest.assert_called_once_with(report)

    def test_import_recomputes_and_discards_embedded_review(self):
        data = risk_agent.assess(network([20, 0, 0, 0, 0, 0, 0]))
        fake = dict(summary="가져온 임의 의견", advice=[])
        data.update(review=fake, ranking=[2], counts={}, trend=[], events=[])
        data["nodes"][0].update(severity="normal", score=0, affected=[3],
                                evidence="조작", recommendation="조작", advice=fake)
        result = server.evaluate_network(dict(mode="import", data=data, review=fake))
        report = result["report"]
        self.assertEqual(report["nodes"][0]["score"], 75)
        self.assertEqual(report["counts"]["critical"], 1)
        self.assertEqual(report["ranking"][0], 1)
        self.assertEqual(report["nodes"][0]["affected"], [])
        self.assertEqual(report["trend"], [dict(severity="critical", score=75)])
        self.assertIsNone(result["review"])
        self.assertNotIn("조작", str(report))
        self.assertNotIn(fake["summary"], str(result))
        self.latest.assert_called_once_with(report)

    def test_loopback_risk_endpoint(self):
        with server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler) as http:
            thread = Thread(target=http.serve_forever, args=(0.02,), daemon=True)
            thread.start()
            try:
                def post(body, headers=None):
                    conn = HTTPConnection(*http.server_address, timeout=5)
                    try:
                        conn.request("POST", "/api/risk", body,
                                     {"Content-Type": "application/json", **(headers or {})})
                        response = conn.getresponse()
                        return response.status, json.load(response)
                    finally:
                        conn.close()

                status, demo = post('{"mode":"demo","step":1}')
                self.assertEqual(status, 200)
                self.assertEqual(demo["report"]["counts"]["normal"], 7)
                body = json.dumps(dict(mode="custom", data=risk_agent.demo()))
                self.assertGreater(len(body), 2048)
                status, custom = post(body)
                self.assertEqual(status, 200)
                self.assertEqual(custom["report"]["source"], "custom")
                imported = custom["report"]
                imported["nodes"][2].update(severity="normal", score=0)
                imported["review"] = {"summary": "가져온 임의 의견"}
                status, result = post(json.dumps(dict(mode="import", data=imported)))
                self.assertEqual(status, 200)
                self.assertEqual(result["report"]["nodes"][2]["score"], 79)
                self.assertIsNone(result["review"])
                self.assertNotIn("review", result["report"])
                self.assertEqual(post('{"mode":"demo","step":0}')[0], 400)
                self.assertEqual(post("{")[0], 400)
                self.assertEqual(post("", {"Content-Length": str(512 * 1024 + 1)})[0], 413)
                self.assertEqual(post("{}", {"Content-Type": "text/plain"})[0], 415)
                self.assertEqual(post("{}", {"Origin": "null"})[0], 403)
            finally:
                http.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main()
