#!/usr/bin/env python3
"""T-030 selection-feedback mutants - owns the AC2 (and AC1/AC5) red/green table.

Each mutant writes one of the defects PB-051/PB-052/PB-053 was, or the regression the
neighbouring ticket pinned, back into the tree, and the owning node test must go RED. The
claim the table makes is narrow and checkable: for every defect named here, the owning test
is RED, and it is the one the ticket says owns it. A mutant that stays green is a test that
does not exist, whatever its name suggests.

  M1  AC2  a click on another own piece while one is selected falls through the selection
           branch and reaches the order branch - the PM's 81/90/118-round orders (PB-052).
           Owner: selection_hit (the AC2 legs the e9a8bfa commit added at scales 2/4/8).
  M2  AC2  the selected piece's own badge is a candidate over its neighbour cells again, so a
           selected unit has no one-cell move - the T-028 AC8 regression.
           Owner: selection_hit AC8 leg.
  M3  AC1  the dark casing under the accent ring is dropped, leaving the bright ring on the
           badge's own pale face - the exact PB-051 defect T-030 replaced.
           Owner: selection_feedback (casing + accent strokes at three pulse phases).
  M4  AC1  selectionMarkFor answers null: the selected piece looks like every other piece.
           Owner: selection_feedback mark geometry.
  M5  AC5  routePolyline wraps each point on its own instead of unwrapping the run, so a
           319 -> 0 step draws across the whole map - PB-053.
           Owner: selection_feedback seam unwrap + routeSpan.

PB-1072 (narrower driver, PM #20731): the census at d38571e measured this battery killed at
2309 s (38 min) with its rows ungraded - the driver ran the WHOLE node suite once per mutant
(six full-suite runs, ~6.5 min each) to grade five owners. The driver is now narrowed, with
the MUTANTS table (anchors, replacements, owners, whys) byte-identical:
  * the control is still the FULL suite, green, before any mutant - attribution unchanged;
  * each mutant runs the suite through run.mjs's own sanctioned single-node filter
    (OPENCHQ_NODES_ONLY=<owner>.mjs), so the row is graded on the real runner's failure line
    ("node test failed: <owner>:") instead of paying for all 569 pins;
  * the owner is a member of the suite and run.mjs exits non-zero when any node fails, so an
    owner RED is a suite RED - the narrowed driver measures the owner directly and the suite
    claim follows from the runner's own contract;
  * a suite-run timeout is GRADED, not raised (rc=124 row, battery continues), and the battery
    prints its own wall time in the summary.
The tree must be clean before and after; any mutant that leaves it dirty aborts the run.

Usage:  OPENCHQ_DATA=<extract> python3 t030_selection_mutants.py <worktree>
"""
import os
import re
import subprocess
import sys
import time
import pathlib

from _harness import battery

WT, LOG = battery("t030_selection_mutants", env_prefix="T030")
CONTROL_TIMEOUT = int(os.environ.get("T030_CONTROL_TIMEOUT", "900"))
ROW_TIMEOUT = int(os.environ.get("T030_ROW_TIMEOUT", "300"))
COMMAND = WT / "web/public/command.mjs"
RENDER = WT / "web/public/render.mjs"

PICK = '  if (picked) return { kind: "piece", piece: picked };'
HIT_FILTER = (
    "    hits = hits.filter((hit) => String(hit.piece.id) !== String(selectedId)\n"
    "      || (wrapX(Number(hit.piece.x), boardW) === cell.x && Number(hit.piece.y) === cell.y));"
)
# PB-926 batch 7: re-anchored 4 -> 5. PB-060 widened the selection casing (render.mjs
# paintSelectionMark); the literal width-4 casing no longer exists, so the sweep counts the
# anchor as STALE. The mutation is unchanged: the casing stroke turns into the accent ink.
CASING = "  ctx.strokeStyle = mark.casing;\n  ctx.lineWidth = 5;"
MARK_HEAD = "export function selectionMarkFor(groups, view, opts = {}) {\n  const selectedId = opts.selectedId;"
UNWRAP = "    else x += wrapDelta(raw, cell.x, boardW);"


def at(path, block):
    """`command.mjs:267` for the worktree as it stands - derived, never recorded."""
    text = path.read_text()
    i = text.find(block)
    if i < 0:
        return "%s:??" % path.name
    return "%s:%d" % (path.name, text.count("\n", 0, i) + 1)


# name, file, old, new, owner (the test that must be the one that fails), why
MUTANTS = [
    ("M1-reselect-to-move", COMMAND, PICK,
     '  if (picked && !hasSelection) return { kind: "piece", piece: picked };',
     "selection_hit",
     "a click on another own piece while one is selected reaches the order branch (%s)" % at(COMMAND, PICK)),
    ("M2-selected-badge-covers-neighbours", COMMAND, HIT_FILTER,
     "    void hits; // mutant: the selected badge is a candidate over its neighbours again",
     "selection_hit",
     "the selected-piece hit filter is gone, so a one-cell move is a re-selection (%s)" % at(COMMAND, HIT_FILTER)),
    ("M3-no-casing", RENDER, CASING,
     "  ctx.strokeStyle = mark.ink;\n  ctx.lineWidth = 5;",
     "selection_feedback",
     "the dark casing under the accent ring is dropped (%s)" % at(RENDER, CASING)),
    ("M4-no-mark", RENDER, MARK_HEAD,
     "export function selectionMarkFor(groups, view, opts = {}) {\n  return null;\n  const selectedId = opts.selectedId;",
     "selection_feedback",
     "selectionMarkFor answers null: the selected piece is unmarked (%s)" % at(RENDER, MARK_HEAD)),
    ("M5-per-point-wrap", RENDER, UNWRAP,
     '    else x = wrapX(cell.x, boardW);',
     "selection_feedback",
     "the route is wrapped per point instead of unwrapped as a run (%s)" % at(RENDER, UNWRAP)),
]

FAILED = re.compile(r"node test failed: ([A-Za-z0-9_]+):")


def git(*a):
    return subprocess.run(["git", "-C", str(WT)] + list(a), capture_output=True, text=True)


def clean_check(stage):
    out = git("status", "--porcelain").stdout.strip()
    if out:
        print("ABORT: tree not clean %s:\n%s" % (stage, out))
        sys.exit(2)


def run_suite(owner=None, timeout=300):
    """One suite run, optionally narrowed to a single node by run.mjs's own filter. Returns
    (returncode, combined output). A timeout returns rc=124 with the timeout named, so the row
    is graded instead of lost (PB-1072)."""
    env = os.environ.copy()
    if owner:
        env["OPENCHQ_NODES_ONLY"] = owner + ".mjs"
    try:
        run = subprocess.run(["node", "web/test/run.mjs"], cwd=str(WT), capture_output=True,
                             text=True, env=env, timeout=timeout)
        return run.returncode, run.stdout + run.stderr
    except subprocess.TimeoutExpired as exc:
        tail = (exc.stdout or b"").decode("utf-8", "replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
        return 124, tail + "\nT030_ROW_TIMEOUT: the suite run exceeded %d s (PB-1072 bounded driver)" % timeout


def main():
    started = time.time()
    clean_check("before the run")
    head = git("rev-parse", "--short", "HEAD").stdout.strip()
    print("worktree %s at %s" % (WT, head))
    if "OPENCHQ_DATA" not in os.environ:
        print("ABORT: OPENCHQ_DATA is unset; the suite would report 8 skips and the table would be measured on a different suite")
        sys.exit(2)

    # Control: the FULL suite, green, before any mutant - the attribution anchor.
    base_rc, base_out = run_suite(timeout=CONTROL_TIMEOUT)
    base_last = [l for l in base_out.splitlines() if "node tests:" in l]
    base_verdict = "GREEN" if base_rc == 0 else "RED"
    print("control (no mutant, full suite): %s :: %s" % (base_verdict, base_last[-1] if base_last else "(no summary)"))
    if base_verdict != "GREEN":
        print("ABORT: the control run is not green; nothing below would mean anything")
        sys.exit(2)

    rows = []
    for name, path, old, new, owner, why in MUTANTS:
        t0 = time.time()
        src = path.read_text()
        if src.count(old) != 1:
            print("ABORT: %s: anchor occurs %d times in %s" % (name, src.count(old), path.name))
            sys.exit(2)
        path.write_text(src.replace(old, new))
        try:
            # The narrowed driver: the real runner, filtered to the owner node (PB-1072).
            run_rc, run_out = run_suite(owner=owner, timeout=ROW_TIMEOUT)
            seconds = time.time() - t0
            verdict = "RED" if run_rc != 0 else "GREEN"
            failed = sorted(set(FAILED.findall(run_out)))
            summary = [l for l in run_out.splitlines() if l.startswith("node tests:")]
            got_owner = owner in failed
            ok = verdict == "RED" and got_owner
            print("%-38s %-5s owner %-18s %-8s %.1fs %s" % (name, verdict, owner, "OK" if ok else "!!", seconds, why))
            print("    %s" % (summary[-1] if summary else "(no summary)"))
            print("    failing: %s" % (", ".join(failed) if failed else "(none)"), flush=True)
            rows.append((name, verdict, owner, ", ".join(failed) or "-", ok))
        finally:
            path.write_text(src)
        clean_check("after mutant " + name)

    bad = [r for r in rows if not r[4]]
    print()
    print("| mutant | suite | owner test | failing tests | as expected |")
    print("|---|---|---|---|---|")
    for name, verdict, owner, failed, ok in rows:
        print("| %s | %s | %s | %s | %s |" % (name, verdict, owner, failed, "yes" if ok else "NO"))
    print()
    print("%d mutants, %d as expected, %d mismatched" % (len(rows), len(rows) - len(bad), len(bad)))
    print("T030_WALL seconds=%.1f" % (time.time() - started))
    if bad:
        sys.exit(1)
    print("MUTANTS_OK")


if __name__ == "__main__":
    main()