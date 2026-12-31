# SPDX-License-Identifier: GPL-2.0-only

import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

from compare import compare


CALLERS = ("app", "shell", "root")
ALPHA = "demo.target.alpha"
BETA = "demo.target.beta"
TARGETS = (ALPHA, BETA)
SCRIPT = Path(__file__).with_name("compare.py").resolve()


def manifest():
    return {
        "build": "fictional-build",
        "targets": [{"name": name, "evidence": "Fictional owner"} for name in TARGETS],
    }


def service(name, descriptor="demo.Interface"):
    return {"name": name, "descriptor": descriptor}


def samples(stage="enabled"):
    rows = []
    stages = ("baseline",) if stage == "baseline" else ("baseline", stage)
    for phase in stages:
        for caller in CALLERS:
            names = [f"demo.{caller}.visible", *TARGETS]
            if phase == "enabled" and caller == "app":
                names = names[:1]
            for index in range(1, 4):
                rows.append({
                    "source": "synthetic",
                    "build": "fictional-build",
                    "boot": f"boot-{phase}",
                    "stage": phase,
                    "caller": caller,
                    "index": index,
                    "exit_code": 0,
                    "error": None,
                    "services": [service(name) for name in names],
                })
    return rows


def group(rows, stage, caller):
    return [row for row in rows if row["stage"] == stage and row["caller"] == caller]


class CompareTests(unittest.TestCase):
    def assert_result(self, result, status, *details):
        self.assertIsInstance(result, dict)
        self.assertEqual(result.get("status"), status, result)
        reasons = result.get("reasons")
        self.assertIsInstance(reasons, list)
        self.assertTrue(reasons)
        for reason in reasons:
            self.assertIsInstance(reason, str)
            self.assertTrue(reason.strip())
        combined = "\n".join(reasons)
        for detail in details:
            if detail.startswith("demo."):
                self.assertRegex(combined, rf"(?<![\w.-]){re.escape(detail)}(?![\w.-])")
            else:
                self.assertIn(detail.casefold(), combined.casefold(), reasons)

    def test_baseline_and_each_expected_stage_ignore_order(self):
        for stage in ("baseline", "inactive", "enabled", "disabled", "uninstalled"):
            with self.subTest(stage=stage):
                rows = samples(stage)
                for row in rows:
                    if row["index"] == 2 or row["stage"] != "baseline":
                        row["services"].reverse()
                self.assert_result(compare(rows[::-1], manifest(), stage), "match")

    def test_device_samples_and_boot_reuse_are_valid(self):
        rows = samples()
        for row in rows:
            row.update(source="device", boot="same-boot")
        self.assert_result(compare(rows, manifest(), "enabled"), "match")

    def test_same_count_with_different_exact_names_is_a_mismatch(self):
        for replacement in ("demo.target.alpha_placeholder", "demo.target.Alpha"):
            with self.subTest(replacement=replacement):
                rows = samples("inactive")
                for row in group(rows, "inactive", "app"):
                    row["services"][1] = service(replacement)
                self.assert_result(compare(rows, manifest(), "inactive"),
                                   "mismatch", "app", ALPHA, replacement)

    def test_enabled_target_with_empty_descriptor_is_still_present(self):
        rows = samples()
        for row in group(rows, "enabled", "app"):
            row["services"].append(service(BETA, ""))
        self.assert_result(compare(rows, manifest(), "enabled"), "mismatch", "app", BETA)

    def test_empty_descriptor_is_valid_when_consistent(self):
        rows = samples()
        for row in rows:
            row["services"][0]["descriptor"] = ""
        self.assert_result(compare(rows, manifest(), "enabled"), "match")

    def test_unexpected_stable_changes_for_each_caller(self):
        for caller in CALLERS:
            with self.subTest(caller=caller):
                rows = samples()
                changed_name = f"demo.{caller}.added"
                for row in group(rows, "enabled", caller):
                    row["services"].append(service(changed_name))
                self.assert_result(compare(rows, manifest(), "enabled"),
                                   "mismatch", caller, changed_name)

    def test_recovery_requires_all_targets_to_return(self):
        for stage in ("disabled", "uninstalled"):
            with self.subTest(stage=stage):
                rows = samples(stage)
                for row in group(rows, stage, "app"):
                    row["services"].pop()
                self.assert_result(compare(rows, manifest(), stage), "mismatch", "app", BETA)

    def test_descriptor_changes_in_or_between_stages_require_review(self):
        for changed_count in (1, 3):
            with self.subTest(changed_count=changed_count):
                rows = samples()
                for row in group(rows, "enabled", "root")[:changed_count]:
                    row["services"][1]["descriptor"] = "demo.Changed"
                self.assert_result(compare(rows, manifest(), "enabled"),
                                   "unverified", "root", ALPHA)

    def test_dynamic_names_are_excluded_on_both_sides_without_hiding_stable_errors(self):
        for dynamic_stage in ("baseline", "enabled"):
            for count in (1, 2):
                with self.subTest(dynamic_stage=dynamic_stage, count=count):
                    rows = samples()
                    dynamic = "demo.dynamic"
                    for phase in ("baseline", "enabled"):
                        limit = count if phase == dynamic_stage else 3
                        for row in group(rows, phase, "shell")[:limit]:
                            row["services"].append(service(dynamic))
                    self.assert_result(compare(rows, manifest(), "enabled"),
                                       "unverified", "shell", dynamic)
                    for row in group(rows, "enabled", "shell"):
                        row["services"].pop(0)
                    self.assert_result(compare(rows, manifest(), "enabled"),
                                       "mismatch", "shell", "demo.shell.visible")

    def test_dynamic_name_reconciliation_is_separate_for_each_caller(self):
        rows = samples()
        name = "demo.shared"
        group(rows, "baseline", "app")[0]["services"].append(service(name))
        for row in group(rows, "enabled", "root"):
            row["services"].append(service(name))
        self.assert_result(compare(rows, manifest(), "enabled"), "mismatch", "root", name)

    def test_failed_or_empty_sampling_takes_priority_over_stable_difference(self):
        errors = (
            {"error": "permission_denied"},
            {"exit_code": 127},
            {"exit_code": 1, "error": "command_failed"},
            {"services": []},
        )
        for changes in errors:
            with self.subTest(changes=changes):
                rows = samples()
                for row in group(rows, "enabled", "shell"):
                    row["services"].append(service("demo.extra"))
                group(rows, "enabled", "root")[1].update(changes)
                self.assert_result(compare(rows, manifest(), "enabled"), "unverified", "root")

    def test_missing_stage_caller_or_sampling_slot_is_unverified(self):
        rows = samples()
        for label, incomplete, details in (
            ("all samples", [], ()),
            ("baseline", [row for row in rows if row["stage"] != "baseline"], ("baseline",)),
            ("selected stage", [row for row in rows if row["stage"] != "enabled"], ("enabled",)),
            ("caller", [row for row in rows if row["caller"] != "root"], ("root",)),
            ("slot", rows[:-1], ("root",)),
        ):
            with self.subTest(missing=label):
                self.assert_result(compare(incomplete, manifest(), "enabled"), "unverified", *details)

    def test_each_target_needs_positive_evidence_in_all_app_baselines(self):
        for removed_count in (1, 3):
            with self.subTest(removed_count=removed_count):
                rows = samples()
                for row in group(rows, "baseline", "app")[:removed_count]:
                    row["services"].pop()
                for row in group(rows, "enabled", "shell"):
                    row["services"].append(service("demo.extra"))
                self.assert_result(compare(rows, manifest(), "enabled"), "unverified", "app", BETA)

    def test_empty_target_list_is_unverified(self):
        targets = manifest()
        targets["targets"] = []
        self.assert_result(compare(samples(), targets, "enabled"), "unverified")

    def test_invalid_cohort_and_duplicate_slot(self):
        for changes in (
            {"build": "another-build"},
            {"source": "device"},
            {"stage": "disabled"},
            {"boot": "another-boot"},
            {"index": 2},
        ):
            with self.subTest(changes=changes):
                rows = samples()
                if "boot" in changes:
                    for row in group(rows, "baseline", "app"):
                        row.update(changes)
                else:
                    rows[0].update(changes)
                self.assert_result(compare(rows, manifest(), "enabled"), "invalid")
        targets = manifest()
        targets["build"] = "another-build"
        self.assert_result(compare(samples(), targets, "enabled"), "invalid")
        self.assert_result(compare(samples(), manifest(), "baseline"), "invalid")

    def test_invalid_sample_fields(self):
        for field in samples()[0]:
            with self.subTest(missing=field):
                rows = samples()
                del rows[0][field]
                self.assert_result(compare(rows, manifest(), "enabled"), "invalid")
        for field, value in (
            ("extra", None), ("source", "mock"), ("build", ""), ("boot", "boot "),
            ("stage", "running"), ("caller", "system"), ("index", True), ("index", 1.0),
            ("index", 0), ("index", 4), ("exit_code", False), ("exit_code", "0"),
            ("error", ""), ("error", 1), ("services", {}), ("services", ["demo.service"]),
            ("services", [{"name": ALPHA}]), ("services", [{"descriptor": "demo.Interface"}]),
            ("services", [dict(service(ALPHA), extra=True)]),
            ("services", [service(ALPHA, None)]), ("services", [service(7)]),
            ("services", [service("")]), ("services", [service(" demo.name")]),
            ("services", [service("demo name")]), ("services", [service("demo\tname")]),
            ("services", [service(ALPHA), service(ALPHA, "")]),
        ):
            with self.subTest(field=field, value=value):
                rows = samples()
                rows[0][field] = value
                self.assert_result(compare(rows, manifest(), "enabled"), "invalid")
        self.assert_result(compare({"samples": samples()}, manifest(), "enabled"), "invalid")

    def test_invalid_manifest_fields(self):
        for targets in (
            [], {}, {"build": "fictional-build"}, {"targets": []},
            dict(manifest(), extra=True), dict(manifest(), build=""),
            dict(manifest(), build="fictional-build "), dict(manifest(), targets={}),
        ):
            with self.subTest(manifest=targets):
                self.assert_result(compare(samples(), targets, "enabled"), "invalid")
        for target in (
            "demo.name", {"name": ALPHA}, {"evidence": "owner"},
            dict(manifest()["targets"][0], extra=True),
            {"name": "", "evidence": "owner"}, {"name": "demo name", "evidence": "owner"},
            {"name": "demo.name ", "evidence": "owner"}, {"name": 1, "evidence": "owner"},
            {"name": ALPHA, "evidence": ""}, {"name": ALPHA, "evidence": " owner"},
            {"name": ALPHA, "evidence": "owner "}, {"name": ALPHA, "evidence": None},
        ):
            with self.subTest(target=target):
                targets = dict(manifest(), targets=[target])
                self.assert_result(compare(samples(), targets, "enabled"), "invalid")
        targets = manifest()
        targets["targets"].append({"name": ALPHA, "evidence": "Another fictional owner"})
        self.assert_result(compare(samples(), targets, "enabled"), "invalid")

    def run_cli(self, sample_bytes, manifest_bytes, *args):
        with tempfile.TemporaryDirectory() as directory:
            sample_path = Path(directory, "samples.json")
            manifest_path = Path(directory, "targets.json")
            sample_path.write_bytes(sample_bytes)
            manifest_path.write_bytes(manifest_bytes)
            return subprocess.run(
                [sys.executable, "-B", str(SCRIPT), str(sample_path), str(manifest_path), *args],
                cwd=directory, capture_output=True, timeout=10,
            )

    @staticmethod
    def encode(data):
        return json.dumps(data, ensure_ascii=False).encode("utf-8")

    def test_cli_status_exit_codes_and_api_agree(self):
        targets = manifest()
        targets["targets"][0]["evidence"] = "虚构归属"
        mismatch = samples()
        for row in group(mismatch, "enabled", "app"):
            row["services"].append(service(ALPHA))
        for rows, status, code, details in (
            (samples(), "match", 0, ()),
            (mismatch, "mismatch", 1, ("app", ALPHA)),
            (samples()[:-1], "unverified", 2, ("root",)),
            ({}, "invalid", 3, ()),
        ):
            with self.subTest(status=status):
                process = self.run_cli(self.encode(rows), self.encode(targets), "--stage", "enabled")
                self.assertEqual(process.returncode, code, (process.stdout, process.stderr))
                output = json.loads(process.stdout.decode("utf-8"))
                self.assert_result(output, status, *details)
                self.assertEqual(output, compare(rows, targets, "enabled"))

    def test_cli_rejects_bad_json_and_utf8_without_traceback(self):
        rows = self.encode(samples())
        targets = self.encode(manifest())
        cases = (
            ("truncated samples", b"[{", targets),
            ("invalid UTF-8", rows, targets.replace(b"Fictional owner", b"\xff", 1)),
            ("duplicate sample key", rows.replace(b'"index": 1', b'"index": 1, "index": 1', 1), targets),
            ("duplicate manifest key", rows, targets.replace(b'"name":', b'"name":"ignored","name":', 1)),
            *((constant, rows.replace(b'"exit_code": 0', b'"exit_code": ' + constant, 1), targets)
              for constant in (b"NaN", b"Infinity", b"-Infinity")),
        )
        for label, sample_bytes, manifest_bytes in cases:
            with self.subTest(case=label):
                process = self.run_cli(sample_bytes, manifest_bytes, "--stage", "enabled")
                self.assertEqual(process.returncode, 3, (process.stdout, process.stderr))
                self.assertNotIn(b"Traceback", process.stdout + process.stderr)
                self.assert_result(json.loads(process.stdout.decode("utf-8")), "invalid")

    def test_cli_requires_explicit_stage(self):
        process = self.run_cli(self.encode(samples("baseline")), self.encode(manifest()))
        self.assertNotEqual(process.returncode, 0, (process.stdout, process.stderr))


if __name__ == "__main__":
    unittest.main()
