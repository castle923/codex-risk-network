import copy
import json
import unittest
from unittest.mock import patch

from risk_agent import demo, assess
from server import evaluate_network


class Simulation(unittest.TestCase):
    def setUp(self):
        self.baseline = assess(demo())

    def modify(self, node, value, report=None):
        return evaluate_network(dict(mode="simulation", node=node, value=value, data=report or self.baseline))

    def test_isolated_change(self):
        original = copy.deepcopy(self.baseline)
        with patch("server.warehouse_source.snapshot", side_effect=AssertionError), \
                patch("server.risk_review.latest", side_effect=AssertionError):
            before = dict(self.baseline, source="warehouse")
            result = self.modify(3, 200, before)
        self.assertEqual(self.baseline, original)
        self.assertIsNone(result["review"])
        after = result["report"]
        self.assertEqual(after["source"], "simulation")
        self.assertEqual(after["nodes"][2]["score"], 20)
        self.assertEqual(after["nodes"][2]["streak"], 1)
        self.assertEqual(after["ranking"][0], 4)
        self.assertEqual(after["nodes"][1]["value"], 86)
        self.assertEqual(after["nodes"][1]["streak"], 10)
        self.assertEqual(after["trend"][-1]["score"], 56)
        self.assertEqual(after["nodes"][2]["affected"], [1, 2, 6])
        self.assertEqual(after["events"][0], dict(ago=0, id=3, severity="normal", value=200))
        self.assertEqual([len(n["history"]) for n in after["nodes"]], [30]*7)

    def test_missing_and_recovery(self):
        after = self.modify(3, None)["report"]
        self.assertEqual(after["counts"]["unknown"], 1)
        self.assertIsNone(after["nodes"][2]["score"])
        recovered = self.modify(3, 948, after)["report"]
        self.assertEqual(recovered["nodes"][2]["streak"], 1)
        self.assertEqual(recovered["nodes"][2]["history"], [948])
        self.assertEqual(recovered["nodes"][2]["detail"], "")

    def test_exported_report_retains_simulation_status(self):
        after = self.modify(1, 750)["report"]
        data = json.loads(json.dumps(after))
        imported = evaluate_network(dict(mode="import", data=data))
        self.assertEqual(imported["report"]["nodes"], after["nodes"])
        self.assertEqual(imported["report"]["source"], "simulation")
        self.assertNotEqual(imported["report"]["status"], "connected")

    def test_validation(self):
        for node, value in [(True, 0), (0, 0), (8, 0), (3, True), (3, -1), (3, 1e10), (2, "20")]:
            with self.assertRaises(ValueError):
                self.modify(node, value)
        with self.assertRaises(ValueError):
            evaluate_network(dict(mode="simulation", node=3, data=self.baseline))
