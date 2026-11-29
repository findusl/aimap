#!/usr/bin/env python3
"""Stage AIMAP's ordinary browser oracle and run the pinned cargo-fallow CLI."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
E2E = ROOT / "8_tooling/e2e"
TOOLS = HERE / "fallow"
FIXTURE_BINARIES = ("aimap-imap-fixture", "aimap-ai-fixture", "aimap-storage-fixture")


def tool(variable, name, version, args):
    path = shutil.which(os.environ.get(variable, name))
    if not path:
        raise ValueError(f"Install {name} {version}, or set {variable} to its executable")
    reported = subprocess.check_output([path, *args], text=True).split()
    if version not in reported:
        raise ValueError(f"Expected {name} {version}, got {' '.join(reported)}")
    return str(Path(path).resolve())


def copy(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        shutil.copytree(source, target, ignore=shutil.ignore_patterns("node_modules", "target", "__pycache__"))
    else:
        shutil.copy2(source, target)


def variant_keys(suite, env, group):
    result = subprocess.check_output(
        ["node", "node_modules/playwright/cli.js", "test", "--config", "fallow.config.ts",
         "--list", "--reporter=json", "catalog.spec.ts"], cwd=suite,
        env=dict(env, AIMAP_FALLOW_CATALOG_GROUP=group), text=True)
    keys = [spec["title"] for file in json.loads(result)["suites"] for spec in file["specs"]]
    if not keys or len(set(keys)) != len(keys):
        raise ValueError(f"Expected unique {group} variant keys from Playwright")
    return keys


def stage(out, cases, scale_cases, env, build_fixtures):
    workspace = out / "source"
    backend = workspace / "5_backend"
    suite = workspace / "8_tooling/e2e"
    for rel in [".cargo", "5_backend/Cargo.toml", "5_backend/src", "5_backend/migrations",
                "6_frontend", "2_end-to-end-tests"]:
        copy(ROOT / rel, workspace / rel)
    copy(ROOT / "5_backend/Cargo.lock", workspace / "Cargo.lock")
    for rel in ["cases", "chain", "fixtures", "support", "deployment.ts", "tests/chains.spec.ts",
                "package.json", "package-lock.json"]:
        copy(E2E / rel, suite / rel)
    copy(TOOLS / "catalog.ts", suite / "tests/catalog.spec.ts")
    (suite / "node_modules").symlink_to(E2E / "node_modules", target_is_directory=True)
    (suite / "fallow.config.ts").write_text(
        "import { defineConfig } from '@playwright/test';\n"
        "export default defineConfig({ testDir: './tests', workers: 1 });\n")
    (workspace / "Cargo.toml").write_text('[workspace]\nmembers = ["5_backend"]\nresolver = "3"\n')
    with (backend / "Cargo.toml").open("a") as manifest:
        manifest.write('\n[[bin]]\nname = "aimap"\npath = "src/main.rs"\ntest = false\n')
    catalog = variant_keys(suite, env, "ordinary")
    selected = cases or catalog
    if len(set(selected)) != len(selected) or set(selected) - set(catalog):
        raise ValueError(f"Duplicate or unknown ordinary case in {selected}")
    if scale_cases:
        available = variant_keys(suite, env, "scale")
        if len(set(scale_cases)) != len(scale_cases) or set(scale_cases) - set(available):
            raise ValueError(f"Duplicate or unknown scale variant in {scale_cases}")
    # The fixed numeric ID stays readable. Hex preserves spaces, slashes and any UTF-8 variant.
    names = {}
    for key in catalog:
        case, variant = key.split("/", 1)
        names[key] = "tc_" + case.replace("-", "_") + "_" + variant.encode().hex()
    (out / "catalog.json").write_text(json.dumps({
        "names": names, "selected": selected, "scale": scale_cases,
    }, indent=2))
    tests = backend / "tests"
    tests.mkdir()
    with (tests / "browser_cases.rs").open("w") as rust:
        rust.write((TOOLS / "proxy.rs").read_text())
        for key in selected:
            literal = json.dumps(key, ensure_ascii=False)
            rust.write(f'\n#[test]\nfn {names[key]}() {{ browser_case({literal}); }}\n')
    fingerprint = hashlib.sha256()
    for source in [*sorted(TOOLS.iterdir()), Path(__file__)]:
        if source.is_file():
            fingerprint.update(source.read_bytes())
    for command in [["node", "--version"], ["node", "node_modules/playwright/cli.js", "--version"]]:
        fingerprint.update(subprocess.check_output(command, cwd=suite, env=env))
    if build_fixtures:
        subprocess.run(["cargo", "build", "--workspace", "--frozen", "--target-dir", "target"],
                       cwd=E2E / "fixtures", env=env, check=True)
        for name in FIXTURE_BINARIES:
            executable = E2E / "fixtures/target/debug" / name
            if not executable.is_file() or not os.access(executable, os.X_OK):
                raise ValueError(f"Cargo did not build fixture executable {name}")
            staged = suite / "fixtures/target/debug" / name
            copy(executable, staged)
            fingerprint.update(name.encode() + b"\0")
            fingerprint.update(hashlib.sha256(staged.read_bytes()).digest())
    (workspace / "browser-fingerprint").write_text(f"{env['AIMAP_E2E_SEED']}\n{fingerprint.hexdigest()}\n")
    return workspace, selected


def complete_map(path, expected):
    try:
        data = json.loads(path.read_bytes())
        names = data["tests"] + data["unmapped"]
        return (data["format"] == 2 and data["fail_alone"] == [] and
                len(names) == len(expected) and set(names) == expected)
    except (KeyError, TypeError, ValueError):
        return False


def stage_comparison_base(workspace, ref):
    """Let cargo-fallow compare its private source tree with a real feature base."""
    revision = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", ref + "^{commit}"], cwd=ROOT, text=True
    ).strip()
    subprocess.run(["git", "init", "--quiet"], cwd=workspace, check=True)
    subprocess.run(["git", "fetch", "--quiet", "--no-tags", "--depth=1", str(ROOT), revision],
                   cwd=workspace, check=True)
    subprocess.run(["git", "reset", "--quiet", "--mixed", "FETCH_HEAD"], cwd=workspace, check=True)
    return revision


def inventory_text(rows):
    """Stable Git representation; source-line moves alone do not change identity."""
    by_id = sorted(rows, key=lambda row: row["id"])
    if len({row["id"] for row in by_id}) != len(by_id):
        raise ValueError("Duplicate native IDs in mutation inventory")
    return "".join(f'{row["id"]}\t{row["file"]}\t{row["operator"]}\n' for row in by_id)


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["inventory", "inspect", "run"])
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--id", help="native candidate for inspect")
    parser.add_argument("--case", dest="cases", action="append", help="exact ordinary variant key")
    parser.add_argument("--scale-case", action="append", default=[],
                        help="exact scale variant key to run after ordinary survivors are known")
    parser.add_argument("--file", action="append", default=[], help="backend source path relative to workspace")
    parser.add_argument("--since", metavar="GIT_REV", help="select mutants on lines changed since this revision")
    parser.add_argument("--max-mutants", type=int)
    parser.add_argument("--no-schema", action="store_true")
    parser.add_argument("--no-selection", action="store_true")
    parser.add_argument("--seed", default="aimap-fallow-v1")
    parser.add_argument("--timeout", type=int, help="native mutant timeout in seconds")
    opt = parser.parse_args()
    if (opt.command == "inspect") != bool(opt.id):
        parser.error("--id is required only for inspect")
    if opt.since and opt.command == "inspect":
        parser.error("--since applies to inventory and run")
    if opt.command != "run" and any([opt.max_mutants is not None, opt.no_schema, opt.no_selection,
                                     opt.timeout, opt.scale_case]):
        parser.error("mutation execution options require run")
    if any(n is not None and n <= 0 for n in [opt.timeout, opt.max_mutants]):
        parser.error("limits must be positive")
    for name in opt.file:
        if Path(name).is_absolute() or not (ROOT / name).resolve().is_relative_to(ROOT / "5_backend/src"):
            parser.error("--file must name a path under 5_backend/src")
    if sys.platform not in ("darwin", "linux"):
        parser.error("the native process guard and descriptor transport require macOS or Linux")
    fallow = tool("CARGO_FALLOW", "cargo-fallow", "0.5.0", ["--version"])
    nextest = tool("CARGO_NEXTEST", "cargo-nextest", "0.9.152", ["nextest", "--version"])
    out = opt.out.resolve()
    if any(out.is_relative_to(ROOT / directory) for directory in
           (".cargo", "5_backend", "6_frontend", "2_end-to-end-tests", "8_tooling/e2e")):
        parser.error("--out must be outside the staged input directories")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    (out / "calls").mkdir()
    env = {k: v for k, v in os.environ.items() if not k.startswith(("AIMAP_", "NEXTEST_", "FALLOW_"))}
    for key in ("LLVM_PROFILE_FILE", "CARGO_TARGET_DIR", "RUSTC_WRAPPER", "RUSTC_WORKSPACE_WRAPPER"):
        env.pop(key, None)
    shim = out / "bin"
    shim.mkdir()
    cargo = shutil.which("cargo")
    if not cargo:
        raise ValueError("cargo is required")
    copy(TOOLS / "cargo", shim / "cargo")
    copy(TOOLS / "bridge.py", shim / "cargo-nextest")
    copy(TOOLS / "rustc-wrapper", shim / "rustc-wrapper")
    env.update(AIMAP_FALLOW_OUT=str(out), AIMAP_FALLOW_BRIDGE=str(shim / "cargo-nextest"),
               AIMAP_FALLOW_CARGO=os.path.abspath(cargo), AIMAP_FALLOW_NEXTEST=nextest, AIMAP_E2E_SEED=opt.seed, CARGO_NET_OFFLINE="true")
    env["PATH"] = str(shim) + os.pathsep + env["PATH"]
    workspace, selected = stage(out, opt.cases, opt.scale_case, env, opt.command != "inventory")
    # A run-specific Cargo workspace wrapper would otherwise change the fixture binary hash
    # on every launch and invalidate all reusable maps. Only AIMAP needs instrumentation.
    env["RUSTC_WORKSPACE_WRAPPER"] = str(shim / "rustc-wrapper")
    dispatch = subprocess.check_output(["cargo", "nextest", "--aimap-fallow-bridge"], cwd=workspace, env=env, text=True)
    if Path(dispatch.strip()) != shim / "cargo-nextest":
        raise ValueError("private nextest bridge was bypassed")
    args = [fallow, "mutants", "--frozen", "--format", "json",
            "--work-dir", str(out / "work")]
    if opt.since:
        args += ["--in-diff", stage_comparison_base(workspace, opt.since)]
    if opt.command == "inventory":
        args += ["--list"]
    else:
        args += ["--jobs", "1"]
    if opt.command == "run":
        args.append("--no-doctests")
    if opt.command == "inspect":
        args += ["--inspect", opt.id]
    for name in opt.file:
        args += ["--file", name]
    for option in ["max_mutants", "timeout"]:
        if value := getattr(opt, option):
            args += ["--" + option.replace("_", "-"), str(value)]
    for option in ["no_schema", "no_selection"]:
        if getattr(opt, option):
            args.append("--" + option.replace("_", "-"))
    # Share complete coverage maps; keep verdict journals private to this invocation.
    cache = ROOT / ".local/fallow-coverage-cache"
    local = workspace / "target/fallow-mutation/aimap"
    local.mkdir(parents=True)
    names = json.loads((out / "catalog.json").read_text())["names"]
    expected = {"aimap::browser_cases$" + names[key] for key in selected}
    for path in cache.glob("coverage-*.json"):
        if complete_map(path, expected):
            shutil.copyfile(path, local / path.name)
    (out / "invocation.json").write_text(json.dumps({
        "args": args, "seed": opt.seed, "ordinary_cases": len(selected), "reduced_registry": bool(opt.cases),
        "scale_cases": opt.scale_case,
        "fallow": fallow, "nextest": nextest,
    }, indent=2) + "\n")
    print(f"{opt.command}: {len(selected)} ordinary variants; evidence at {out}", flush=True)
    with tempfile.TemporaryDirectory(prefix="aimap-fallow-", dir="/tmp") as tmp:
        env["TMPDIR"] = tmp + "/"
        with (out / "result.json").open("w") as report:
            native = subprocess.run(args, cwd=workspace, env=env, stdout=report)
    if (out / "invalid").exists():
        raise ValueError(f"Campaign incomplete: {(out / 'invalid').read_text().strip()}")
    if native.returncode:
        raise ValueError(f"cargo-fallow exited {native.returncode}; see {out / 'result.json'}")
    result = json.loads((out / "result.json").read_text())
    if opt.command == "inventory":
        (out / "inventory.tsv").write_text(inventory_text(result["mutants"]))
    if result.get("baseline", {}).get("failures") or result.get("baseline", {}).get("regressions"):
        raise ValueError("Baseline failures or regressions; see result.json")
    if result.get("selection", {}).get("tests_fail_alone"):
        raise ValueError("Reference case(s) failed in isolation; see result.json")
    if opt.command == "run" and result["mutants"]:
        if result["baseline"]["clean"]["nextest"]["pass"] != len(selected):
            raise ValueError("Native clean baseline omitted ordinary variants")
        for row in result["mutants"]:
            if row["status"] in ("killed", "survived") and not any((out / "calls").glob(f"mutant-{row['id']}-*")):
                raise ValueError("Missing native mutation handoff evidence")
    if opt.command != "inventory":
        cache.mkdir(parents=True, exist_ok=True)
        for path in local.glob("coverage-*.json"):
            if not complete_map(path, expected):
                raise ValueError(f"Incomplete native reference map; see {path}")
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as temp:
                temp.write(path.read_bytes())
            os.replace(temp.name, cache / path.name)
    print(out / "result.json")
    if opt.scale_case:
        with tempfile.TemporaryDirectory(prefix="aimap-fallow-scale-", dir="/tmp") as tmp:
            subprocess.run([str(shim / "cargo-nextest"), "scale-follow-up"],
                           cwd=workspace, env=dict(env, TMPDIR=tmp + "/"), check=True)
        print(out / "scale-result.json")


if __name__ == "__main__":
    try:
        run()
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
