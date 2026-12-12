"""Offline review boundary tests. Codex is never executed."""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import risk_review as rr


def report():
    nodes = [dict(id=i, name=f"private{i}", metric="sensitiveMetric", unit="unit",
                  detail="privateDetails", action="privateAction", dependsOn=[] if i == 1 else [1],
                  severity="normal", value=5, warn=10, critical=20, history=[1, 5], score=20)
             for i in rr.IDS]
    nodes[-1].update(value=None, score=None, history=[], severity="unknown")
    return dict(source="custom", name="privateRegion", status="ready", nodes=nodes,
                extraText="otherMetadata", note="privateNotes")


def answer():
    return dict(summary="7번 노드는 값이 없습니다.",
                advice=[dict(id=i, comment="해당 노드의 관측 상태를 확인하세요.") for i in rr.IDS])


class ReviewTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name)
        self.path = self.base / "private.json"
        self.path.write_text(json.dumps(report()), encoding="utf8")
        for obj, key, replacement in (
            (rr, "REVIEWS", self.base / "results"),
            (sys, "argv", ["risk_review.py", str(self.path)]),
        ):
            ctx = patch.object(obj, key, replacement)
            ctx.start()
            self.addCleanup(ctx.stop)
        blocked = patch.object(rr.subprocess, "run", side_effect=AssertionError("unexpected CLI"))
        self.run_mock = blocked.start()
        self.addCleanup(blocked.stop)

    def test_matching_label_threshold_and_int_float(self):
        a = report()
        b = copy.deepcopy(a)
        b["nodes"][0]["history"] = [1.0, 5.0]
        b["nodes"][0]["warn"] = 10.0
        b["nodes"].reverse()
        b["createdAt"] = "ignored"
        self.assertEqual(rr.fingerprint(a), rr.fingerprint(b))
        for key, value in [("name", "새 이름"), ("critical", 25),
                           ("history", [3, 5]), ("dependsOn", [2])]:
            changed = copy.deepcopy(a)
            changed["nodes"][0][key] = value
            self.assertNotEqual(rr.fingerprint(a), rr.fingerprint(changed))

    def test_bounded_numeric_input(self):
        for key, value in [("id", True), ("id", 2), ("value", -1), ("value", float("inf")),
                           ("score", None), ("score", 101), ("score", 0.3), ("score", 19),
                           ("severity", "normal\n"), ("dependsOn", [1]), ("dependsOn", [2, 2]),
                           ("critical", 10), ("warn", 0), ("history", [0] * 31),
                           ("history", [float("nan")]), ("history", ["label"])]:
            with self.subTest(key=key, value=value):
                r = report()
                r["nodes"][0][key] = value
                with self.assertRaises(ValueError):
                    rr.fingerprint(r)
                self.assertIsNone(rr.latest(r))

    def test_invalid_output(self):
        for value in ["<b>의견</b>", "제목\n명령", "http://주소", "가" * 181, "English"]:
            a = answer()
            a["advice"][2]["comment"] = value
            with self.assertRaises(ValueError):
                rr._answer(a)
        a = answer()
        a["advice"][0]["id"] = 7
        with self.assertRaises(ValueError):
            rr._answer(a)
        with self.assertRaises(ValueError):
            rr._answer(dict(answer(), score=15))

    def test_cancel_never_calls_cli(self):
        with patch("builtins.input", return_value=""), patch("builtins.print"):
            rr.main()
        self.run_mock.assert_not_called()
        self.assertIsNone(rr.latest(report()))
        self.assertFalse(rr.REVIEWS.exists())

    def test_anonymous_prompt_and_local_storage(self):
        def cli(command, cwd, input, **kwargs):
            self.assertIn("--ephemeral", command)
            self.assertIn("--skip-git-repo-check", command)
            self.assertEqual(command[command.index("--sandbox") + 1], "read-only")
            self.assertEqual(command[-1], "-")
            self.assertEqual([p.name for p in Path(cwd).iterdir()], ["schema.json"])
            prompt = input.decode("utf8")
            for secret in ("private", "sensitiveMetric", "otherMetadata", str(self.path)):
                self.assertNotIn(secret, prompt)
            self.assertEqual(json.loads(prompt.splitlines()[-1]), rr._snapshot(report())[1])
            Path(command[command.index("--output-last-message") + 1]).write_text(
                json.dumps(answer()), encoding="utf8")
            return subprocess.CompletedProcess(command, 0)
        self.run_mock.side_effect = cli
        with patch.object(rr.shutil, "which", return_value="codex"), \
                patch("builtins.input", return_value="YES"), patch("builtins.print"):
            rr.main()
        self.run_mock.assert_called_once()
        saved = rr.latest(report())
        self.assertEqual(saved["summary"], answer()["summary"])
        self.assertEqual(saved["advice"], answer()["advice"])
        self.assertIsNone(rr.latest(dict(report(), name="another network")))
        path, = rr.REVIEWS.rglob("*.json")
        path.write_text(json.dumps(dict(saved, summary="<테스트>")), encoding="utf8")
        self.assertIsNone(rr.latest(report()))


if __name__ == "__main__":
    unittest.main()
