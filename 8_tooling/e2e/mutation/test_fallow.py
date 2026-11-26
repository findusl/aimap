"""Regression checks for the pinned native map and isolated coverage handoff."""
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


if __name__ == "__main__":
    unittest.main()
