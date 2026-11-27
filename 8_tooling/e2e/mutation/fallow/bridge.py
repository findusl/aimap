#!/usr/bin/env python3
"""The scoped cargo-nextest entry point used by fallow.py, pinned to v0.5.0."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

OUT = Path(os.environ["AIMAP_FALLOW_OUT"])
NEXT = os.environ["AIMAP_FALLOW_NEXTEST"]
CATALOG = json.loads((OUT / "catalog.json").read_text())
SUITE = "aimap::browser_cases$"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def native_name(key):
    return SUITE + CATALOG["names"][key]


def directory(label):
    return Path(tempfile.mkdtemp(prefix=label + "-", dir=OUT / "calls"))


def save(path, value):
    path.write_text(json.dumps(value, indent=2) + "\n")


def browser(run, binary, keys, overrides, group="ordinary"):
    suite = OUT / "source/8_tooling/e2e"
    trace = run / "chain.json"
    env = dict(os.environ, AIMAP_E2E_BACKEND_BIN=str(binary), AIMAP_E2E_GROUP=group,
               AIMAP_E2E_WORKERS="1", AIMAP_E2E_TRACE=str(trace), **overrides)
    with (run / "browser.log").open("wb") as log:
        process = subprocess.run(
            ["node", "node_modules/playwright/cli.js", "test", "--config", "fallow.config.ts",
             "--reporter=line", "--output", str(run / "playwright"), "chains.spec.ts"],
            cwd=suite, env=env, stdout=log, stderr=subprocess.STDOUT)
    report = json.loads(trace.read_text())
    replay = "AIMAP_E2E_REPLAY" in overrides
    try:
        entries, failed = outcomes(report, process.returncode, keys, env["AIMAP_E2E_SEED"], "all" if replay else group)
    except ValueError as error:
        detail = next(iter(report.get("errors", [])), str(error)).splitlines()[0]
        raise ValueError(f"{error}: {detail} (see {trace})") from error
    return report, entries, failed


def outcomes(report, code, keys, seed, group):
    require(report["version"] == 1 and report["group"] == group and report["workers"] == 1 and
            report["seed"] == seed, "unexpected browser report identity")
    statuses = {case_key(e): e["status"] for e in report["coverage"]}
    require(len(statuses) == len(report["coverage"]) and set(statuses) == set(keys), "wrong coverage registry")
    entries = []
    for chain in report["chains"]:
        if not chain["cases"] and "startedAtMs" not in chain and not chain.get("error"):
            continue  # Planned tail after a fail-fast stop.
        require(chain["verifiedClean"] and not chain.get("error") and chain.get("endedAtMs") is not None,
                "deployment, fixture or cleanup error")
        entries.extend(chain["cases"])
    require(all(e["status"] in ("passed", "failed") for e in entries), "unfinished case in browser report")
    failed = [e for e in entries if e["status"] == "failed"]
    if code == 0:
        require(not failed and not report["errors"] and all(status == "passed" for status in statuses.values()),
                "incomplete successful browser report")
        require(set(keys) <= {case_key(e) for e in entries}, "missing passed case execution")
    else:
        require(code == 1 and len(failed) == len(report["errors"]) == 1 and failed[0] == entries[-1],
                "browser or harness failed without one terminal case failure")
    return entries, failed


def case_key(entry):
    return entry["id"] + "/" + entry["variant"]


def reference(phase, run, key, binary):
    save(run / "request.json", {"case": key, "binary": binary})
    opts = {"AIMAP_E2E_CASE": key}
    snapshot = None
    if phase == "coverage":
        # Fallow provides a distinct profile folder on each isolated nextest invocation.
        snapshot = Path(os.environ["LLVM_PROFILE_FILE"]).parent / "aimap-target.profraw"
        require(snapshot.parent.is_dir() and not snapshot.exists(), "invalid coverage destination")
        opts["AIMAP_FALLOW_PROFILE"] = str(snapshot)
    if phase == "clean" and not (OUT / "clean-aimap").exists():
        # A native rebuild replaces its scratch executable before confirmation.
        shutil.copy2(binary, OUT / "clean-aimap")
    if CATALOG.get("scale") and phase == "inactive-schema" and not (OUT / "inactive-aimap").exists():
        shutil.copy2(binary, OUT / "inactive-aimap")
    _, _, failed = browser(run, binary, [key], opts)
    require(not failed, f"reference case failed: {key}")
    if snapshot:
        require(snapshot.is_file() and snapshot.stat().st_size > 0, f"missing AIMAP target profile: {key}")


def active_record(run, mutant):
    info = os.fstat(9)
    require(stat.S_ISREG(info.st_mode) and info.st_size == 30, "expected native schema record on FD 9")
    record = os.pread(9, info.st_size, 0)
    require(record == ("fallow-mutant:" + mutant).encode(), "schema activation and native candidate disagree")
    path = run / "active"
    path.write_bytes(record)
    return path


def verify_control(run, report, failure):
    chain = next(chain for chain in report["chains"] if failure in chain["cases"])
    route = [case_key(entry) for entry in chain["cases"]]
    # Same seed, chain number and complete case prefix reconstruct the same clean history.
    for path in (OUT / "calls").glob("clean-*/chain.json"):
        clean = json.loads(path.read_text())
        for reference in clean["chains"]:
            prefix = reference["cases"][:len(route)]
            if (reference["number"] == chain["number"] and not clean["errors"]
                    and [case_key(e) for e in prefix if e["status"] == "passed"] == route):
                save(run / "control.json", {"reference": str(path), "chain": chain["number"]})
                return
    control = run / "control"
    control.mkdir()
    _, _, failed = browser(control, OUT / "clean-aimap", route, {
        "AIMAP_E2E_REPLAY": str(run / "chain.json"), "AIMAP_E2E_REPLAY_CHAIN": str(chain["number"]),
    })
    require(not failed, "mutant failure also failed clean replay")


def successor_origin(report, failure):
    if failure.get("role") != "successor":
        return None
    chain = next(chain["cases"] for chain in report["chains"] if failure in chain["cases"])
    index = chain.index(failure)
    while index > 0 and chain[index].get("role") == "successor":
        index -= 1
    origin = chain[index]
    return origin if origin.get("role") == "target" and origin["status"] == "passed" else None


def failure_site(case):
    return (case_key(case), case.get("failingStep"), case.get("failureKind"))


def rebuild_snapshot(mutant):
    return OUT / "scale-rebuilds" / mutant


def fixture_inputs(events, ports):
    inputs = []
    for event in events:
        payload = event["input"]
        command, port = payload["command"], payload.get("port")
        if command == "listening":
            if type(port) is int:
                ports[port] = event["fixture"]
            continue
        if command == "start" and type(port) is int and port in ports:
            event = {**event, "input": {**payload, "port": {"fixture": ports[port]}}}
        inputs.append(event)
    return inputs


def matching_scale_history(control, attempt):
    # Exact selection uses a single clean deployment. Compare reused ports by
    # fixture identity and compare only the commands the failing attempt reached.
    require(len(control["chains"]) == len(attempt["chains"]) == 1, "ambiguous scale history")
    before, after = control["chains"][0], attempt["chains"][0]
    require(before["number"] == after["number"] and before["plan"] == after["plan"],
            "scale route differs from its reference")
    require(len(after["cases"]) <= len(before["cases"]), "scale run went beyond its reference route")
    expected_ports, observed_ports = {}, {}
    for expected, observed in zip(before["cases"], after["cases"]):
        expected_inputs = fixture_inputs(expected["fixtures"], expected_ports)
        observed_inputs = fixture_inputs(observed["fixtures"], observed_ports)
        require(case_key(expected) == case_key(observed) and expected["start"] == observed["start"]
                and (expected_inputs == observed_inputs if expected["status"] == observed["status"]
                     else expected_inputs[:len(observed_inputs)] == observed_inputs),
                "scale fixture inputs differ from the reference")


def scale_attempt(run, binary, key, active=None):
    opts = {"AIMAP_FALLOW_SCALE_CASE": key}
    if active:
        opts["AIMAP_FALLOW_ACTIVE_FILE"] = str(active)
    binary_digest = hashlib.sha256()
    with binary.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            binary_digest.update(chunk)
    save(run / "request.json", {
        "case": key, "binary": str(binary), "sha256": binary_digest.hexdigest(),
        "active": str(active) if active else None,
    })
    report, _, failed = browser(run, binary, [key], opts, group="scale")
    return report, failed[0] if failed else None


def scale_candidates(rows):
    return [row for row in rows if row["status"] == "survived" or
            (row["status"] == "no_coverage" and row["tier"] == "schema"
             and row.get("reason") == "no test executes this line")]


def scale_control(binary, key, controls, evidence):
    if (binary, key) not in controls:
        run = directory("scale-" + binary.stem)
        row = {"case": key, "binary": binary.name, "trace": str(run)}
        try:
            report, failure = scale_attempt(run, binary, key)
            require(failure is None, "scale control failed")
            controls[binary, key] = report
            row["status"] = "passed"
        except (OSError, ValueError) as error:
            controls[binary, key] = None
            row.update(status="inconclusive", detail=str(error))
        evidence.append(row)
    report = controls[binary, key]
    require(report is not None, f"{binary.name} scale control failed")
    return report


def scale_activation(run, mutant, ordinary_status):
    record = ("fallow-mutant:" + mutant).encode()
    if ordinary_status == "survived":
        records = sorted((OUT / "calls").glob("mutant-" + mutant + "-*/active"))
        require(records and all(path.read_bytes() == record for path in records),
                "no matching ordinary activation record")
        record = records[0].read_bytes()
    active = run / "active"
    active.write_bytes(record)
    return active


def scale_follow_up():
    native = json.loads((OUT / "result.json").read_text())
    candidates = scale_candidates(native["mutants"])
    clean = OUT / "clean-aimap"
    inactive = OUT / "inactive-aimap"
    controls = {}
    results = {"cases": CATALOG["scale"], "controls": [], "mutants": []}
    output = OUT / "scale-result.json"
    save(output, results)
    for row in candidates:
        mutant, tier = row["id"], row["tier"]
        binary = inactive if tier == "schema" else rebuild_snapshot(mutant)
        result = {"id": mutant, "tier": tier, "ordinary_status": row["status"], "cases": []}
        results["mutants"].append(result)
        for key in CATALOG["scale"]:
            item = {"case": key, "status": "inconclusive", "traces": []}
            result["cases"].append(item)
            try:
                binaries = [clean, inactive] if tier == "schema" else [clean]
                references = [scale_control(b, key, controls, results["controls"]) for b in binaries]
                run = directory("scale-mutant-" + mutant)
                item["traces"].append(str(run))
                active = scale_activation(run, mutant, row["status"]) if tier == "schema" else None
                report, failure = scale_attempt(run, binary, key, active)
                for reference in references:
                    matching_scale_history(reference, report)
                if failure is None:
                    item["status"] = "passed"
                else:
                    require(case_key(failure) == key and failure["role"] == "target"
                            and failure["failureKind"] == "assertion" and failure.get("failingStep"),
                            "no numbered assertion failed in the selected scale case")
                    repeat = directory("scale-confirm-" + mutant)
                    item["traces"].append(str(repeat))
                    confirm, repeated = scale_attempt(repeat, binary, key, active)
                    require(repeated is not None and failure_site(repeated) == failure_site(failure),
                            "scale assertion did not reproduce")
                    matching_scale_history(report, confirm)
                    item.update(status="detected", step=failure["failingStep"])
            except (OSError, ValueError) as error:
                item["detail"] = str(error)
            save(output, results)
            if item["status"] == "detected":
                break


def verify_failure(run, binary, options, report, failure, keys, isolated):
    key = case_key(failure)
    require(failure.get("failureKind") in ("assertion", "timeout") and failure.get("failingStep"),
            f"unattributed case failure: {key}")
    if failure.get("role") != "successor":
        # A different prerequisite must not confirm the original killer.
        require(not isolated or key == keys[0], "single-case plain run failed in a different prerequisite")
        if failure["failureKind"] == "assertion":
            verify_control(run, report, failure)
        return key

    label = f"inconclusive required successor {key} at step {failure['failingStep']}"
    origin = successor_origin(report, failure)
    owner = case_key(origin) if origin is not None else None
    require(owner in keys and failure["failureKind"] == "assertion",
            f"{label}: no selected target with a completed body and an attributable successor assertion")
    try:
        if keys != [owner]:
            solo = run / "isolated-target"
            solo.mkdir()
            solo_report, _, failures = browser(solo, binary, [owner], {**options, "AIMAP_E2E_PRIORITY": json.dumps([owner])})
            solo_origin = successor_origin(solo_report, failures[0]) if failures else None
            require(failures and failure_site(failures[0]) == failure_site(failure)
                    and solo_origin is not None and case_key(solo_origin) == owner,
                    f"exact selected target {owner} did not reproduce the failure")
            verify_control(solo, solo_report, failures[0])
        verify_control(run, report, failure)
    except (OSError, ValueError) as error:
        raise ValueError(f"{label}: {error}") from error
    save(run / "successor-failure.json", {"target": owner, "successor": key, "step": failure["failingStep"]})
    return owner


def result_events(entries, keys, failed_key):
    seen = set()
    for entry in entries:
        key = case_key(entry)
        if entry["status"] == "passed":
            if key not in keys or key in seen or key == failed_key:
                continue
            event = "ok"
        else:
            key = failed_key
            event = "timeout" if entry["failureKind"] == "timeout" else "failed"
        name = native_name(key)
        yield {"type": "test", "event": "started", "name": name}
        yield {"type": "test", "event": event, "name": name}
        seen.add(key)


def batch(args, meta):
    # The rebuild's prepared binary path is reused across mutants. Fallow directs
    # stdout into one file per active candidate, including its confirmation.
    stdout = os.fstat(sys.stdout.fileno())
    paths = [p for p in meta.parent.glob("mutant-*-nextest.json") if os.path.samestat(p.stat(), stdout)]
    require(len(paths) == 1, "missing native per-mutant output identity")
    match = re.fullmatch(r"mutant-([0-9a-f]{16})-nextest[.]json", paths[0].name)
    require(match, "invalid native candidate identity")
    mutant = match.group(1)
    run = directory("mutant-" + mutant)
    collect = run / "scheduled.jsonl"
    collect.touch()
    require(args[args.index("-j") + 1] == "1", "expected serial native scheduling")
    opts = {}
    if meta.name == "schema-binaries.json":
        opts["AIMAP_FALLOW_ACTIVE_FILE"] = str(active_record(run, mutant))
    # All parsing of filtersets, priorities and confirmation filters belongs to nextest.
    with (run / "nextest.jsonl").open("w") as events, (run / "nextest.log").open("w") as log:
        subprocess.run([NEXT, *args], env=dict(os.environ, AIMAP_FALLOW_COLLECT=str(collect)),
                       stdout=events, stderr=log, check=True)
    records = [json.loads(line) for line in collect.read_text().splitlines()]
    keys = [key for key, _ in records]
    require(keys and len(keys) == len(set(keys)) and set(keys) <= set(CATALOG["selected"]),
            "unexpected or empty native selection")
    tests = [json.loads(line) for line in (run / "nextest.jsonl").read_text().splitlines()]
    require([e["name"] for e in tests if e.get("type") == "test" and e["event"] == "ok"] ==
            [native_name(k) for k in keys], "nextest scheduled different tests than the adapter recorded")
    meta_json = json.loads(meta.read_text())["rust-build-meta"]
    objects = [b["path"] for binaries in meta_json["non-test-binaries"].values() for b in binaries
               if b["kind"] == "bin-exe" and b["name"] == "aimap"]
    require(len(objects) == 1, "no unique AIMAP binary in native build metadata")
    binary = (Path(meta_json["target-directory"]) / objects[0]).resolve(strict=True)
    require(all(Path(b).resolve(strict=True) == binary for _, b in records), "wrong backend for native build")
    save(run / "request.json", {"mutant": mutant, "args": args, "keys": keys, "binary": str(binary)})
    report, entries, failed = browser(run, binary, keys, {**opts, "AIMAP_E2E_PRIORITY": json.dumps(keys)})
    failed_key = None
    if failed:
        solo_filter = "package(=aimap) & binary(=browser_cases) & test(=" + CATALOG["names"][keys[0]] + ")"
        isolated = "--tool-config-file" not in args and solo_filter in args
        failed_key = verify_failure(run, binary, opts, report, failed[0], keys, isolated)
    elif CATALOG.get("scale") and not opts:
        # A later rebuild can replace the native scratch executable.
        snapshot = rebuild_snapshot(mutant)
        if not snapshot.exists():
            snapshot.parent.mkdir(exist_ok=True)
            shutil.copy2(binary, snapshot)
    for event in result_events(entries, keys, failed_key):
        print(json.dumps(event), flush=True)
    return 100 if failed else 0


def main(args):
    require(not (OUT / "invalid").exists(), "prior reference failure")
    if args == ["scale-follow-up"]:
        scale_follow_up()
        return 0
    if args == ["nextest", "--aimap-fallow-bridge"]:
        print(Path(__file__).resolve())
        return 0
    if args[0] == "reference":
        phase = os.environ["AIMAP_FALLOW_PHASE"]
        run = directory(phase)
        try:
            reference(phase, run, *args[1:])
        except Exception as error:
            (OUT / "invalid").write_text(f"{phase} {args[1]}: {error} (artifacts: {run})")
            raise
        return 0
    if args[:2] != ["nextest", "run"]:
        os.execv(NEXT, [NEXT, *args])
    meta = Path(args[args.index("--binaries-metadata") + 1])
    require(meta.parent == OUT / "work/logs", "unexpected nextest build metadata path")
    if "--no-fail-fast" in args:
        phase = {"clean-binaries.json": "clean", "schema-binaries.json": "inactive-schema",
                 "coverage-binaries.json": "coverage"}[meta.name]
        os.environ["AIMAP_FALLOW_PHASE"] = phase
        # Stop accepting campaign evidence when nextest filters out a reference or an
        # adapter exits before recording its own diagnostic (e.g. a crashed process).
        result = subprocess.run([NEXT, *args], capture_output=True)
        records = [json.loads(line) for line in result.stdout.splitlines()]
        passed = [r["name"] for r in records if r.get("type") == "test" and r["event"] == "ok"]
        expected = [native_name(key) for key in CATALOG["selected"]]
        if phase == "coverage":
            # An isolated nextest test failure excludes the case from Fallow's
            # map. Inspect omits that exclusion from its public JSON.
            snapshot = Path(os.environ["LLVM_PROFILE_FILE"]).parent / "aimap-target.profraw"
            invalid = result.returncode == 100 or (result.returncode == 0 and (
                len(passed) != 1 or passed[0] not in expected or not snapshot.is_file() or not snapshot.stat().st_size))
            detail = f"isolated reference failed or produced no target snapshot ({snapshot.parent})"
        else:
            invalid = result.returncode or sorted(passed) != sorted(expected)
            detail = f"{phase} baseline did not pass every registered variant"
        if invalid and not (OUT / "invalid").exists():
            failure = directory("failed-reference")
            save(failure / "request.json", {"phase": phase, "args": args, "exit": result.returncode})
            (failure / "nextest.jsonl").write_bytes(result.stdout)
            (failure / "nextest.log").write_bytes(result.stderr)
            (OUT / "invalid").write_text(f"{detail} (artifacts: {failure})")
        sys.stderr.buffer.write(result.stderr)
        sys.stdout.buffer.write(result.stdout)
        return result.returncode
    require("--fail-fast" in args and meta.name in ("schema-binaries.json", "clean-binaries.json"),
            "unsupported native mutation invocation")
    return batch(args, meta)


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
        print(f"AIMAP fallow adapter: {error}", file=sys.stderr, flush=True)
        sys.exit(70)
