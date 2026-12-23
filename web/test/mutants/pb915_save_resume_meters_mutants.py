#!/usr/bin/env python3
"""PB-915 battery: resource-meter persistence across save -> resume (the save-door twin of
pb741's film-door arm). Grades web/test/nodes/pb915_save_resume_meters.mjs.

Control: the guard node GREEN on a clean tree (every arm passes).
M-1-fuel-drop:    packMatch strips sides[].fuel            -> G1 red (named arm; A1/S1 collateral)
M-2-dry-drop:     packMatch strips sides[].dry             -> G2 red (named arm)
M-3-meter-reseed: meterOf's copy-of-record sync neutered   -> G3 red (named arm; G4/G5/A1b collateral)

Every mutant: node RED on its named arm with the deterministic failing label, tree restored
after each mutant, md5 of the mutated product files byte-identical before/after (the chain
transcribes them). Anchor pairs are (name, path, old, new, ...) flat tuples so the anchor
sweep (pb883_anchor_sweep_pb887.py) resolves them like any other battery.
"""
import argparse
import os
import subprocess
import sys
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("--worktree", required=True)
parser.add_argument("--log", default=None)
args = parser.parse_args()
WT = Path(args.worktree).resolve()

ROOMS = WT / "web/server/rooms.mjs"
RESOURCES = WT / "web/server/resources.mjs"
NODE_REL = "web/test/nodes/pb915_save_resume_meters.mjs"

PACK_ANCHOR = "const { sites, ...rest } = match;"
M1_NEW = PACK_ANCHOR + """
  if (rest.sides) {
    rest.sides = {};
    for (const k of Object.keys(match.sides || {})) {
      rest.sides[k] = match.sides[k] && typeof match.sides[k] === "object"
        ? { ...match.sides[k], fuel: null }
        : match.sides[k];
    }
  }"""
M2_NEW = PACK_ANCHOR + """
  if (rest.sides) {
    rest.sides = {};
    for (const k of Object.keys(match.sides || {})) {
      rest.sides[k] = match.sides[k] && typeof match.sides[k] === "object"
        ? { ...match.sides[k], dry: false }
        : match.sides[k];
    }
  }"""

SYNC_OLD = '''  if (kind === "fuel" && seat.fuel !== null && seat.fuel !== undefined && Number.isFinite(Number(seat.fuel))
      && Number(seat.fuel) !== Number(meter.held)) {'''
SYNC_NEW = "  if (false) {"

# name, path, old, new, expect, expect_suite ("-" = no suite leg), kind, why
MUTANTS = [
    (
        "M-1-fuel-drop",
        ROOMS,
        PACK_ANCHOR,
        M1_NEW,
        "RED",
        "-",
        "behavioural",
        "packMatch strips sides[].fuel - the save door drops the stock; G1 names it",
    ),
    (
        "M-2-dry-drop",
        ROOMS,
        PACK_ANCHOR,
        M2_NEW,
        "RED",
        "-",
        "behavioural",
        "packMatch strips sides[].dry - the dry flag stops riding the row; G2 names it",
    ),
    (
        "M-3-meter-reseed",
        RESOURCES,
        SYNC_OLD,
        SYNC_NEW,
        "RED",
        "-",
        "behavioural",
        "meterOf's copy-of-record sync neutered - the meter keeps the reserve seed; G3 names it",
    ),
]

# The deterministic failing label each mutant must print on its named arm.
LABELS = {
    "M-1-fuel-drop": "G1 the round trip dropped the planted fuel stock",
    "M-2-dry-drop": "G2 the round trip dropped the planted dry flag",
    "M-3-meter-reseed": "G3 the resumed meter re-seeded from reserve instead of the restored stock",
}


def git(*a):
    return subprocess.run(["git", "-C", str(WT)] + list(a), capture_output=True, text=True)


def clean_check(stage):
    out = git("status", "--porcelain").stdout.strip()
    if out:
        print("ABORT: tree not clean %s:\n%s" % (stage, out))
        sys.exit(2)


def run_node():
    """Run the guard node in a fresh process; returns (verdict, output)."""
    uri = (WT / NODE_REL).as_uri()
    script = (
        "const m = await import(%r);"
        "try { await m.run({}); console.log('PB915_NODE_GREEN'); }"
        "catch (e) { console.error('PB915_NODE_RED: ' + (e && e.message)); process.exit(1); }"
    ) % uri
    run = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=str(WT), capture_output=True, text=True, env=os.environ.copy(),
    )
    verdict = "GREEN" if run.returncode == 0 else "RED"
    return verdict, (run.stdout + run.stderr).strip()


def main():
    clean_check("before the run")
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    print("worktree %s at %s" % (WT, head))

    # Control first: the clean tree must be green, or nothing below means anything.
    verdict, output = run_node()
    ok = verdict == "GREEN" and "PB915_NODE_GREEN" in output
    print("control (clean tree)                 %-5s expected GREEN  %-2s" % (verdict, "OK" if ok else "!!"))
    if not ok:
        print(output[:800])
        print("MISMATCH control: the clean tree is not green - the guard or its ground is broken")
        sys.exit(1)

    rows = []
    verdict_output = {}
    for name, path, old, new, expect, expect_suite, kind, why in MUTANTS:
        src = path.read_text()
        if src.count(old) != 1:
            print("ABORT: %s: anchor occurs %d times in %s" % (name, src.count(old), path.name))
            sys.exit(2)
        path.write_text(src.replace(old, new))
        ok = True
        try:
            verdict, output = run_node()
            verdict_output[name] = output
            good = verdict == expect
            label = LABELS[name]
            named = label in output
            if not named:
                good = False
            print("%-38s %-5s expected %-5s %-2s %-11s named-arm %s" % (name, verdict, expect, "OK" if good else "!!", kind, "OK" if named else "!!"))
            print("    %s" % (output.splitlines()[0][:300] if output.splitlines() else "(no output)"))
            if not good:
                print(output[:800])
            rows.append((name, verdict, expect, good and named))
        finally:
            path.write_text(src)
        clean_check("after mutant " + name)

    bad = [r for r in rows if not r[3]]
    print()
    print("%d mutants, %d as expected, %d mismatched" % (len(rows), len(rows) - len(bad), len(bad)))
    if bad:
        for name, verdict, expect, _ok in bad:
            print("  MISMATCH %s: verdict %s (expected %s), named-arm label present: %s"
                  % (name, verdict, expect, LABELS[name] in (verdict_output.get(name) or "")))
        sys.exit(1)
    print("PB915_MUTANTS_OK")


if __name__ == "__main__":
    main()