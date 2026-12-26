#!/usr/bin/env python3
"""PB-997 mutant battery - the army pass's MUSTER-SITE ANCHOR: one defect at a time in the
nearest-cell selection of armyInfantryBuy (bot.mjs:1385-1406) or armyAirBuy
(bot.mjs:1198-1222), and the pin must red by name and exactly.

Subject: web/test/nodes/pb997_army_muster_anchor.mjs, driven through
web/test/nodes/_only.mjs. No HTTP, no lobby: the node deals real 9999/1986 matches and grades
where a bought unit LANDS.

Census (the pin's header carries the full one; the shape here): the AI domain is densely pinned -
pb969 (unmerged @ c2599d9c) grades focusTarget's SELECTION, pb983 (unmerged @ 82102148) the turn's
ENTRY doors, pb817 the kind-0 fallback firing (its three direct calls all pass focus=null and never
read the landing cell), pb819 the post-30 witnessed refusal, pb791 the air gate and that a plane is
bought, pb794 the purchase loop's budget, pb481/pb797 the cash floor, pb250 the cease-fire answer,
pb904 + t032_bot_level the tier entry and repeat pool. MEASURED DARKNESS, both legs: zero hits
under web/test/mutants/ for the loop's own lines ("const anchor = focus", "gap < best",
"CELL_W - dx", "mustering site"), and the only non-null-focus purchase call in the tree (pb791:184)
grades the event, never the cell. The corroboration probe (log
/mnt/nas/host-ops/openchq/pb997/corroboration.txt) runs the four base pins that touch the purchase
arms under all five mutants here: none reacts, so the selection rung has no arm anywhere.

Five mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that
comes back different is a battery bug to fix before the row quotes it):

  M-1-anchor-ignored        the infantry arm's focus is voided, so every buy takes the scan-order
                            first cell -> (pb997-anchor-nearest + pb997-anchor-wrap-seam +
                            pb997-anchor-tie-first-minimum): A lands (199,19) not (10,100), B lands
                            (199,19) not (1,60), C lands (199,19) not (49,29); D stays green (its
                            expected cell IS the first) and E stays green (the air loop is intact).
  M-2-raw-dx                the infantry arm's gap drops the x-seam wrap -> (pb997-anchor-wrap-seam):
                            focus (319,62) reads (1,60) at raw 318 instead of wrapped 2, so the
                            unit lands (310,60); A, C's tie and D's no-anchor branch are unchanged.
  M-3-tie-last-minimum      the infantry arm's strict < becomes <= -> (pb997-anchor-tie-first-minimum):
                            the later equal re-aims, so the tie at S6's top row lands (51,29) not
                            (49,29); A and B have unique minima and stay green.
  M-4-no-anchor-last-cell   the infantry arm's no-anchor break becomes continue ->
                            (pb997-no-anchor-first-cell): the scan runs on and the LAST cell
                            (10,100) wins instead of the first (199,19); the anchored arms never
                            enter the branch and stay green.
  M-5-air-anchor-ignored    the AIR arm's focus is voided -> (pb997-air-anchor-nearest): the
                            aircraft lands the air mask's first cell (132,13) not S5's own cell
                            (150,70); the infantry arms are untouched.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output. Every mutant
restores web/server/bot.mjs byte-for-byte; the md5 line (pre==restored, printed on its own line
before the comparison, the #19018 nit shape) and the worktree dirty-set check bind each row.

Usage:  python3 web/test/mutants/pb997_army_muster_anchor_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb997_army_muster_anchor_mutants", env_prefix="PB997")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb997_army_muster_anchor.mjs"
BOT = "web/server/bot.mjs"

# Anchors, each verified count==1 in web/server/bot.mjs at cut time. The bare anchor line occurs
# twice (the infantry and air loops are the same shape), so every infantry mutant's anchor carries
# the infantry loop's own unique comment block; the air mutant's anchor carries the unique
# placementMask("aircraft") line above it.
COMMENT = ("  // The mustering site is `select_next_mission`'s pick over the queue of OWN SITES. "
           "This port does\n"
           "  // not model that queue (the same stand-in armyAirBuy names), so the anchor is the "
           "friendly\n"
           "  // city/base cell nearest the army's focus - and the unit lands inside that site's "
           "own ring,\n"
           "  // which is 3402's `calculate_movement_cost(..., kind, 2, ...)`.")
ANCHOR = ("  const anchor = focus && Number.isFinite(Number(focus.x)) && "
          "Number.isFinite(Number(focus.y)) ? focus : null;")
LOOP = ("  let target = null;\n"
        "  let best = Infinity;\n"
        "  for (let id = 0; id < mask.mask.length; id++) {\n"
        "    if (mask.mask[id] !== 1) continue;\n"
        "    const x = id % CELL_W;\n"
        "    const y = (id - x) / CELL_W;\n"
        "    if (!anchor) {\n"
        "      target = { x, y };\n"
        "      break;\n"
        "    }")
DX = "    const dx = Math.abs(Number(anchor.x) - x);"
GAP = "    const gap = Math.max(Math.min(dx, CELL_W - dx), Math.abs(Number(anchor.y) - y));"
LT = "    if (gap < best) {"
INFRA_HEAD = COMMENT + "\n" + ANCHOR + "\n" + LOOP
AIR_ANCHOR = ("    mask = placementMask(match, side, \"aircraft\", board);\n"
              "  } catch {\n"
              "    return false;\n"
              "  }\n"
              "  if (mask.error || !mask.mask) return false;\n" + ANCHOR)

M1_OLD = COMMENT + "\n" + ANCHOR
M1_NEW = (COMMENT + "\n"
          "  const anchor = null; // PB-997 M-1: the focus is ignored, so every buy takes the "
          "scan-order first cell")

M2_OLD = INFRA_HEAD + "\n" + DX + "\n" + GAP
M2_NEW = (INFRA_HEAD + "\n" + DX + "\n"
          "    const gap = Math.max(dx, Math.abs(Number(anchor.y) - y)); // PB-997 M-2: the raw "
          "metric, the x seam is not wrapped")

M3_OLD = M2_OLD + "\n" + LT
M3_NEW = (M2_OLD + "\n"
          "    if (gap <= best) { // PB-997 M-3: a later equal re-aims")

M4_OLD = INFRA_HEAD
M4_NEW = (COMMENT + "\n" + ANCHOR + "\n"
          "  let target = null;\n"
          "  let best = Infinity;\n"
          "  for (let id = 0; id < mask.mask.length; id++) {\n"
          "    if (mask.mask[id] !== 1) continue;\n"
          "    const x = id % CELL_W;\n"
          "    const y = (id - x) / CELL_W;\n"
          "    if (!anchor) {\n"
          "      target = { x, y };\n"
          "      continue; // PB-997 M-4: the scan runs on, so the LAST cell wins\n"
          "    }")

M5_OLD = AIR_ANCHOR
M5_NEW = (AIR_ANCHOR.rsplit(ANCHOR, 1)[0]
          + "  const anchor = null; // PB-997 M-5: the air arm ignores its focus too")

A = "pb997-anchor-nearest"
B = "pb997-anchor-wrap-seam"
C = "pb997-anchor-tie-first-minimum"
D = "pb997-no-anchor-first-cell"
E = "pb997-air-anchor-nearest"

MUTANTS = [
    ("M-1-anchor-ignored", BOT, M1_OLD, M1_NEW, [A, B, C]),
    ("M-2-raw-dx", BOT, M2_OLD, M2_NEW, [B]),
    ("M-3-tie-last-minimum", BOT, M3_OLD, M3_NEW, [C]),
    ("M-4-no-anchor-last-cell", BOT, M4_OLD, M4_NEW, [D]),
    ("M-5-air-anchor-ignored", BOT, M5_OLD, M5_NEW, [E]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb997_army_muster_anchor.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb997-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape):
            # a match backed by a visible value, not a bare token.
            print("md5 %s pre=%s restored=%s" % (rel, original_md5, restored_md5_hex))
            restored_md5 = restored_md5_hex == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB997_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())