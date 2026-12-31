# SPDX-License-Identifier: GPL-2.0-only
"""Compare offline service observations against a build's target manifest."""

import argparse
import json


STAGES = ("baseline", "inactive", "enabled", "disabled", "uninstalled")
CALLERS = ("app", "shell", "root")
INDICES = (1, 2, 3)
EXIT_CODES = {"match": 0, "mismatch": 1, "unverified": 2, "invalid": 3}
SAMPLE_FIELDS = {
    "source", "build", "boot", "stage", "caller", "index", "exit_code",
    "error", "services",
}


def _result(status, reasons):
    return {"status": status, "reasons": reasons}


def _require_fields(value, fields, context):
    if not isinstance(value, dict):
        raise ValueError(f"{context} must be an object")
    missing = fields - value.keys()
    if missing:
        raise ValueError(f"{context} is missing fields: {', '.join(sorted(missing))}")
    if value.keys() - fields:
        raise ValueError(f"{context} has unexpected fields")


def _require_text(value, context):
    if not isinstance(value, str) or not value or value.strip() != value:
        raise ValueError(f"{context} must be a nonempty string without surrounding whitespace")


def _require_name(value, context):
    _require_text(value, context)
    if any(char.isspace() for char in value):
        raise ValueError(f"{context} must not contain whitespace")


def _read_manifest(manifest):
    _require_fields(manifest, {"build", "targets"}, "manifest")
    _require_text(manifest["build"], "manifest build")
    if not isinstance(manifest["targets"], list):
        raise ValueError("manifest targets must be an array")

    names = set()
    for row, target in enumerate(manifest["targets"], 1):
        context = f"manifest target {row}"
        _require_fields(target, {"name", "evidence"}, context)
        name = target["name"]
        _require_name(name, f"{context} name")
        _require_text(target["evidence"], f"{context} evidence")
        if name in names:
            raise ValueError(f"{context} duplicates target name {name!r}")
        names.add(name)
    return names


def _read_services(services, context):
    if not isinstance(services, list):
        raise ValueError(f"{context} services must be an array")
    by_name = {}
    for row, service in enumerate(services, 1):
        item = f"{context} service {row}"
        _require_fields(service, {"name", "descriptor"}, item)
        name = service["name"]
        _require_name(name, f"{item} name")
        if not isinstance(service["descriptor"], str):
            raise ValueError(f"{item} descriptor must be a string")
        if name in by_name:
            raise ValueError(f"{context} duplicates service name {name!r}")
        by_name[name] = service["descriptor"]
    return by_name


def _read_samples(samples, build, stages):
    if not isinstance(samples, list):
        raise ValueError("samples must be an array")
    groups = {(stage, caller): {} for stage in stages for caller in CALLERS}
    boots = {}
    source = None
    for row, sample in enumerate(samples, 1):
        context = f"sample row {row}"
        _require_fields(sample, SAMPLE_FIELDS, context)
        stage, caller, index = sample["stage"], sample["caller"], sample["index"]
        if stage not in STAGES:
            raise ValueError(f"{context} has an unknown stage")
        if caller not in CALLERS:
            raise ValueError(f"{context} ({stage}) has an unknown caller")
        context = f"{context} ({stage} {caller})"
        if type(index) is not int or index not in INDICES:
            raise ValueError(f"{context} index must be an integer from 1 to 3")
        context = f"sample row {row} ({stage} {caller} sample {index})"
        if stage not in stages:
            raise ValueError(f"{context} is outside the selected batch stages")
        if sample["source"] not in ("synthetic", "device"):
            raise ValueError(f"{context} has an unknown source")
        if source is None:
            source = sample["source"]
        if sample["source"] != source:
            raise ValueError(f"{context} mixes sources in one batch")
        _require_text(sample["build"], f"{context} build")
        if sample["build"] != build:
            raise ValueError(f"{context} build differs from the manifest build")
        boot = sample["boot"]
        _require_text(boot, f"{context} boot")
        if boot != boots.setdefault(stage, boot):
            raise ValueError(f"{context} mixes boot identifiers within {stage}")
        group = groups[stage, caller]
        if index in group:
            raise ValueError(f"{context} duplicates a sampling slot")
        if type(sample["exit_code"]) is not int:
            raise ValueError(f"{context} exit_code must be an integer")
        if sample["error"] is not None:
            _require_text(sample["error"], f"{context} error")
        services = _read_services(sample["services"], context)
        group[index] = (sample["exit_code"], sample["error"], services)
    return groups


def _evidence_problems(groups, targets):
    problems = []
    if not targets:
        problems.append("manifest has no targets")
    for (stage, caller), group in groups.items():
        for index in INDICES:
            context = f"{stage} {caller} sample {index}"
            if index not in group:
                problems.append(f"{context} is missing")
                continue
            exit_code, error, services = group[index]
            if exit_code != 0:
                problems.append(f"{context} has a nonzero exit_code")
            if error is not None:
                problems.append(f"{context} reported an error")
            if not services:
                problems.append(f"{context} has an empty service list")

    baseline_app = groups["baseline", "app"]
    if len(baseline_app) == len(INDICES) and all(
        exit_code == 0 and error is None and services
        for exit_code, error, services in baseline_app.values()
    ):
        for name in sorted(targets):
            missing = [str(index) for index in INDICES if name not in baseline_app[index][2]]
            if missing:
                problems.append(
                    f"baseline app target {name!r} is missing in sample(s) {', '.join(missing)}"
                )
    return problems


def _names(names):
    return ", ".join(repr(name) for name in sorted(names))


def _observe(group):
    descriptors = {}
    for _, _, services in group.values():
        for name, descriptor in services.items():
            descriptors.setdefault(name, []).append(descriptor)
    dynamic = {name for name, values in descriptors.items() if len(values) < len(INDICES)}
    return {name: set(values) for name, values in descriptors.items()}, dynamic


def _compare_observations(groups, targets, stage):
    observations = {key: _observe(group) for key, group in groups.items()}
    reviews = []
    for (phase, caller), (descriptors, dynamic) in observations.items():
        if dynamic:
            reviews.append(f"{phase} {caller} has dynamic service names: {_names(dynamic)}")
        changed = {name for name, values in descriptors.items() if len(values) > 1}
        if changed:
            reviews.append(f"{phase} {caller} has descriptor changes within its samples: {_names(changed)}")

    differences = []
    if stage != "baseline":
        for caller in CALLERS:
            baseline, baseline_dynamic = observations["baseline", caller]
            current, current_dynamic = observations[stage, caller]
            dynamic = baseline_dynamic | current_dynamic
            expected = baseline.keys() - dynamic
            actual = current.keys() - dynamic
            context = f"{stage} {caller} control"
            if caller == "app" and stage == "enabled":
                expected -= targets
                context = f"{stage} {caller} target filtering"
            elif caller == "app" and stage in ("disabled", "uninstalled"):
                context = f"{stage} {caller} restoration"
            extra, missing = actual - expected, expected - actual
            if extra:
                differences.append(f"{context} has extra stable services: {_names(extra)}")
            if missing:
                differences.append(f"{context} is missing stable services: {_names(missing)}")
            changed = {name for name in baseline.keys() & current.keys() if baseline[name] != current[name]}
            if changed:
                reviews.append(f"{stage} {caller} has descriptor changes from baseline: {_names(changed)}")

    if differences:
        return _result("mismatch", differences + reviews)
    if reviews:
        return _result("unverified", reviews)
    if stage == "baseline":
        return _result("match", ["baseline evidence meets the readiness checks"])
    return _result("match", [f"{stage} app, shell and root match the expected comparison with baseline"])


def compare(samples, manifest, stage):
    """Return the status and reasons for decoded JSON inputs at the given stage."""
    if stage not in STAGES:
        return _result("invalid", ["unknown comparison stage"])
    stages = ("baseline",) if stage == "baseline" else ("baseline", stage)
    try:
        targets = _read_manifest(manifest)
        groups = _read_samples(samples, manifest["build"], stages)
    except ValueError as error:
        return _result("invalid", [f"{stage}: {error}"])
    problems = _evidence_problems(groups, targets)
    if problems:
        return _result("unverified", problems)
    return _compare_observations(groups, targets, stage)


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON object key")
        result[key] = value
    return result


def _reject_constant(_value):
    raise ValueError("non-standard JSON constant")


def _load_json(path, label):
    try:
        with open(path, encoding="utf-8") as stream:
            return json.load(stream, object_pairs_hook=_unique_object, parse_constant=_reject_constant)
    except OSError as error:
        raise ValueError(f"cannot read {label}: {error.strerror or type(error).__name__}") from None
    except UnicodeError:
        raise ValueError(f"{label} is not valid UTF-8") from None
    except RecursionError:
        raise ValueError(f"{label} JSON nesting is too deep") from None
    except ValueError as error:
        raise ValueError(f"invalid {label} JSON: {error}") from None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("samples", metavar="SAMPLES.json")
    parser.add_argument("targets", metavar="TARGETS.json")
    parser.add_argument("--stage", required=True, choices=STAGES)
    args = parser.parse_args()
    try:
        samples = _load_json(args.samples, "SAMPLES")
        manifest = _load_json(args.targets, "TARGETS")
    except ValueError as error:
        result = _result("invalid", [f"{args.stage}: {error}"])
    else:
        result = compare(samples, manifest, args.stage)
    print(json.dumps(result))
    return EXIT_CODES[result["status"]]


if __name__ == "__main__":
    raise SystemExit(main())
