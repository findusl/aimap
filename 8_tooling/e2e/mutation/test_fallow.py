"""Regression checks for the pinned native map and isolated coverage handoff."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import fallow

from fallow import complete_map

BRIDGE = Path(__file__).parent / "fallow/bridge.py"
ONE = "aimap::browser_cases$one"
TWO = "aimap::browser_cases$two"


class PlatformTests(unittest.TestCase):
    def test_macos_and_linux_reach_native_tool_discovery(self):
        for platform in ("darwin", "linux"):
            with (self.subTest(platform=platform), patch("sys.platform", platform),
                  patch("sys.argv", ["fallow", "inventory", "--out", "unused"]),
                  patch.object(fallow, "tool", side_effect=FileNotFoundError("missing pinned executable"))):
                with self.assertRaisesRegex(FileNotFoundError, "missing pinned executable"):
                    fallow.run()


class CoverageTests(unittest.TestCase):
    def test_unknown_case_stays_in_map_but_missing_or_failed_alone_case_invalidates_it(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "coverage.json"
            for unknown, excluded, valid in [([TWO], [], True), ([], [TWO], False), ([], [], False)]:
                path.write_text(json.dumps({"format": 2, "tests": [ONE], "unmapped": unknown, "fail_alone": excluded}))
                self.assertEqual(complete_map(path, {ONE, TWO}), valid)

    def test_proxy_dying_before_its_reference_writes_a_diagnostic_invalidates_inspection(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            (out / "calls").mkdir()
            meta = out / "work/logs/coverage-binaries.json"
            meta.parent.mkdir(parents=True)
            (out / "catalog.json").write_text(json.dumps({"selected": ["key"], "names": {"key": "one"}}))
            fake = out / "cargo-nextest"
            fake.write_text(f"""#!/bin/sh
echo '{{"type":"test","event":"failed","name":"{ONE}"}}'
exit 100
""")
            fake.chmod(0o700)
            call = subprocess.run([BRIDGE, "nextest", "run", "--no-fail-fast", "--binaries-metadata", meta],
                                  env=dict(os.environ, AIMAP_FALLOW_OUT=tmp, AIMAP_FALLOW_NEXTEST=str(fake),
                                           LLVM_PROFILE_FILE=str(out / "%p-%m.profraw")), capture_output=True)
            self.assertEqual(call.returncode, 100)
            self.assertIn("isolated reference failed", (out / "invalid").read_text())
            self.assertEqual(json.loads(call.stdout)["name"], ONE)


class SuccessorAttributionTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.run_path = Path(directory.name)
        self.target = self.case("001-01", "target")
        self.other = self.case("001-02", "target")
        self.successor = self.case("001-03", "successor", failed=True)
        self.keys = ["001-01/default", "001-02/default"]
        (self.run_path / "catalog.json").write_text(json.dumps({
            "selected": self.keys, "names": dict(zip(self.keys, ("one", "two"))),
        }))
        spec = importlib.util.spec_from_file_location("fallow_bridge_test", BRIDGE)
        self.bridge = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, AIMAP_FALLOW_OUT=directory.name, AIMAP_FALLOW_NEXTEST="unused"):
            spec.loader.exec_module(self.bridge)

    @staticmethod
    def case(case_id, role, failed=False):
        entry = {"id": case_id, "variant": "default", "role": role, "status": "passed"}
        return dict(entry, status="failed", failingStep=2, failureKind="assertion") if failed else entry

    def verify(self, entries, keys=None, isolated=False):
        report = {"chains": [{"cases": entries}]}
        return self.bridge.verify_failure(self.run_path, "binary", {}, report, entries[-1],
                                          keys or self.keys, isolated)

    def test_exact_reproduction_attributes_transitive_unregistered_suffix_to_target_only(self):
        middle = self.case("001-04", "successor")
        prefix = [self.target, middle, self.successor]
        clean_before = self.other
        isolated = {"chains": [{"cases": prefix}]}
        with (patch.object(self.bridge, "browser", return_value=(isolated, prefix, [self.successor])) as browser,
              patch.object(self.bridge, "verify_control") as control):
            failed = self.verify([clean_before, *prefix])
        self.assertEqual(failed, self.keys[0])
        self.assertEqual(browser.call_args.args[2], [failed])
        self.assertEqual(control.call_count, 2)
        events = list(self.bridge.result_events([clean_before, *prefix], self.keys, failed))
        self.assertEqual([(entry["event"], entry["name"]) for entry in events],
                         [("started", TWO), ("ok", TWO), ("started", ONE), ("failed", ONE)])
        self.assertEqual(json.loads((self.run_path / "successor-failure.json").read_text()), {
            "target": failed, "successor": "001-03/default", "step": 2,
        })

    def test_plain_exact_target_requires_clean_control_for_the_same_successor(self):
        with (patch.object(self.bridge, "browser") as browser,
              patch.object(self.bridge, "verify_control") as control):
            self.assertEqual(self.verify([self.target, self.successor], [self.keys[0]], isolated=True), self.keys[0])
        browser.assert_not_called()
        control.assert_called_once()

    def test_unreproduced_or_pre_target_successor_is_inconclusive(self):
        altered = dict(self.successor, failingStep=1)
        solo = {"chains": [{"cases": [self.target, altered]}]}
        with (patch.object(self.bridge, "browser", return_value=(solo, [], [altered])) as browser,
              patch.object(self.bridge, "verify_control") as control):
            with self.assertRaisesRegex(ValueError, "inconclusive.*did not reproduce"):
                self.verify([self.target, self.successor])
            self.assertEqual(browser.call_count, 1)
            with self.assertRaisesRegex(ValueError, "inconclusive.*no selected target"):
                self.verify([dict(self.target, role="prerequisite"), self.successor])
            self.assertEqual(browser.call_count, 1)
        control.assert_not_called()
        self.assertFalse((self.run_path / "successor-failure.json").exists())

    def test_failed_clean_control_does_not_attribute_the_successor(self):
        with patch.object(self.bridge, "verify_control", side_effect=ValueError("mutant failure also failed clean replay")):
            with self.assertRaisesRegex(ValueError, "inconclusive.*failed clean replay"):
                self.verify([self.target, self.successor], [self.keys[0]], isolated=True)
        self.assertFalse((self.run_path / "successor-failure.json").exists())

    def test_existing_prerequisite_confirmation_keeps_its_original_failure_identity(self):
        ordinary_failure = self.case("001-03", "prerequisite", failed=True)
        with patch.object(self.bridge, "verify_control") as control:
            self.assertEqual(self.verify([ordinary_failure]), "001-03/default")
            with self.assertRaisesRegex(ValueError, "different prerequisite"):
                self.verify([ordinary_failure], [self.keys[0]], isolated=True)
        control.assert_called_once()

    def test_scale_is_dispatched_only_for_survivors_and_schema_candidates_without_line_coverage(self):
        rows = [
            {"id": status, "status": status, "tier": "schema"}
            for status in ("killed", "survived", "flaky", "timeout", "runtime_error", "compile_error", "pending")
        ]
        uncovered = {"id": "uncovered", "status": "no_coverage", "tier": "schema",
                     "reason": "no test executes this line"}
        rows += [uncovered, dict(uncovered, id="rebuild", tier="rebuild"),
                 dict(uncovered, id="unread", reason="no build reads this code with the default features")]
        self.assertEqual([row["id"] for row in self.bridge.scale_candidates(rows)], ["survived", "uncovered"])

    def test_ordinary_kills_do_not_dispatch_even_a_scale_control(self):
        native = self.run_path / "result.json"
        original = json.dumps({"mutants": [{"id": "killed", "status": "killed", "tier": "schema"}]})
        native.write_text(original)
        with (patch.dict(self.bridge.CATALOG, {"scale": ["017-08/default"]}),
              patch.object(self.bridge, "scale_attempt") as attempt):
            self.bridge.scale_follow_up()
        attempt.assert_not_called()
        self.assertEqual(native.read_text(), original)
        self.assertEqual(json.loads((self.run_path / "scale-result.json").read_text()), {
            "cases": ["017-08/default"], "controls": [], "mutants": [],
        })

    def test_scale_history_matches_the_same_reused_fixture_port(self):
        def history(first_port, second_port, reused_port):
            return {"chains": [{"number": 1, "plan": {}, "cases": [
                {"id": "001-01", "variant": "default", "status": "passed", "start": {"id": "001"},
                 "fixtures": [
                     {"fixture": "imap-1", "input": {"command": "listening", "port": first_port}},
                     {"fixture": "imap-2", "input": {"command": "listening", "port": second_port}},
                 ]},
                {"id": "002-01", "variant": "default", "status": "passed", "start": {"id": "002"},
                 "fixtures": [{"fixture": "imap-3", "input": {"command": "start", "port": reused_port}}]},
            ]}]}

        control = history(40100, 40101, 40100)
        self.bridge.matching_scale_history(control, history(40200, 40201, 40200))
        with self.assertRaisesRegex(ValueError, "fixture inputs differ"):
            self.bridge.matching_scale_history(control, history(40200, 40201, 40201))


if __name__ == "__main__":
    unittest.main()
