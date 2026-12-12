"""No live Codex calls. Exercise both CLI boundaries and the real research engine."""

import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import lab
import engine


SYMBOL = "BTCUSDT"
PROPOSE = dict(key="volPct", value=2, comment="검증 비용 부담에 따른 진입 빈도 감소를 가정합니다.")
YES = dict(approve=True, comment="개발 구간에서 거래 표본을 검토했습니다.")
NO = dict(approve=False, comment="하락장의 손실 가능성을 추가로 검토해야 합니다.")


class LabTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        settings = patch.object(lab, "RESULTS", Path(folder.name))
        settings.start()
        self.addCleanup(settings.stop)
        # Any unexpected model invocation must fail immediately.
        proc = patch.object(lab.subprocess, "run", side_effect=AssertionError("실제 호출 금지"))
        self.proc = proc.start()
        self.addCleanup(proc.stop)

    def test_develop_excludes_final_period(self):
        bars = lab.load_bars(SYMBOL)
        end = len(bars) * 4 // 5
        bars[end:] = [None] * (len(bars) - end)
        with patch.object(lab, "load_bars", return_value=bars), \
                patch.object(lab, "research", side_effect=AssertionError("최종 기간 사용 금지")):
            result = lab.develop(SYMBOL)
        self.assertNotIn("test", result)
        self.assertEqual(result["developmentBars"], end)

    def test_sessions_are_isolated_and_final_scored_once(self):
        prompts, folders = [], set()
        def mock_exec(command, cwd, input, **kwargs):
            self.assertIn("--skip-git-repo-check", command)
            self.assertIn("read-only", command)
            self.assertIn('model_reasoning_effort="xhigh"', command)
            self.assertIn("--ephemeral", command)
            self.assertEqual({p.name for p in Path(cwd).iterdir()}, {"schema.json"})
            folders.add(cwd)
            prompts.append(input.decode("utf8"))
            answer = [PROPOSE, YES, YES][len(prompts)-1]
            Path(command[command.index("--output-last-message") + 1]).write_text(
                json.dumps(answer), encoding="utf8")
            return subprocess.CompletedProcess(command, 0)
        self.proc.side_effect = mock_exec
        with patch.object(lab.shutil, "which", return_value="codex"), patch("builtins.print"), \
                patch.object(lab, "research", wraps=engine.research) as final:
            record = lab.run(SYMBOL)
        final.assert_called_once()
        self.assertEqual(len(folders), 3)
        self.assertTrue(record["accepted"])
        self.assertIn("탐색용", record["rule"])
        self.assertEqual(record, lab.latest(SYMBOL))
        self.assertIsNone(lab.latest("ETHUSDT"))
        self.assertIsNone(lab.latest("../BTCUSDT"))
        self.assertNotIn(PROPOSE["comment"], prompts[1])
        self.assertNotIn(YES["comment"], prompts[2])
        self.assertNotIn('"accepted"', prompts[1])
        self.assertNotIn('"reason"', prompts[2])
        for role, prompt in zip(lab.ROLES, prompts):
            self.assertIn(f"alpha_{role}", prompt)
            self.assertIn("alpha-research", prompt)
            self.assertNotIn('"test"', prompt)

    def test_veto_or_inferior_candidate_reverts(self):
        for case in ([PROPOSE, NO, YES], [PROPOSE, YES, NO],
                     [dict(PROPOSE, key="exit", value=8), YES, YES]):
            with self.subTest(case=case), patch.object(lab, "_ask", side_effect=case), \
                    patch.object(lab, "research", wraps=engine.research) as final:
                record = lab.run(SYMBOL)
                self.assertFalse(record["accepted"])
                self.assertEqual(final.call_args.kwargs["trials"], engine.TRIALS)
                self.assertEqual(record, lab.latest(SYMBOL))
        self.assertEqual(len(list(lab.RESULTS.rglob("*.json"))), 3)

    def test_stress_overrides_votes(self):
        evidence = dict(proposal=dict(accepted=True), proposalStress=dict(
            returnPct=0.0, halted=False, open=False, overtrading=False, trades=3))
        self.assertTrue(lab._decide(evidence, YES, YES))

    def test_bad_review_never_opens_holdout(self):
        with patch.object(lab, "_ask", side_effect=[PROPOSE, YES, dict(NO, approve=1)]), \
                patch.object(lab, "research") as final:
            with self.assertRaises(ValueError):
                lab.run(SYMBOL)
            final.assert_not_called()
            self.assertIsNone(lab.latest(SYMBOL))
        for proposal in (dict(PROPOSE, value=True), dict(PROPOSE, key="capital"),
                         dict(PROPOSE, value=1000), dict(PROPOSE, comment="설명" * 141),
                         dict(PROPOSE, command="추가"), dict(PROPOSE, comment="<비정상 태그입니다>")):
            with self.assertRaises(ValueError):
                lab._review("researcher", proposal)

    def test_latest_rejects_invalid_data(self):
        with patch.object(lab, "_ask", side_effect=[PROPOSE, YES, YES]):
            r = lab.run(SYMBOL)
        path, = lab.RESULTS.rglob("*.json")
        for bad in (dict(r, accepted=1), dict(r, symbol="ETHUSDT"), dict(r, risk="나" * 301),
                    dict(r, createdAt="2026-13-32"), dict(r, test=dict(r["test"], fees=float("nan"))),
                    dict(r, test=dict(r["test"], halted="false")), dict(r, test={}), None):
            path.write_text(json.dumps(bad), encoding="utf8")
            self.assertIsNone(lab.latest(SYMBOL))


if __name__ == "__main__":
    unittest.main()
