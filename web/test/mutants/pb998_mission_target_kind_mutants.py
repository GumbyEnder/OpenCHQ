#!/usr/bin/env python3
"""PB-998 mutant battery - the air-mission TARGET-NIBBLE resolver missionTargetKind
(web/server/air.mjs): one defect at a time in which object's kind a strike/bomb click resolves to,
and the pin must red by name and exactly.

Subject: web/test/nodes/pb998_mission_target_kind.mjs, driven through web/test/nodes/_only.mjs. No
HTTP, no lobby: the pin deals real 1942 matches through the production sendMission and reads the
launch event's own nibble and local_a.

Census (the pin's header carries the full one; the shape here): the air domain is densely pinned -
pb468_air_fail grades the resolver's odds arithmetic by handing resolveAirMission the kind directly,
pb157_bomb grades what a bombing run costs, pb297/pb351 the strike exchange, t033_oil and
pb178_bomb_radius the sortie's oil bill, pb990_airstrip_kind_set the berth set, pb526/pb296a the
transfer charge. None of them drives sendMission's own click, so none reads the kind
missionTargetKind pulls off the cell. MEASURED DARKNESS: the corroboration probe
(/mnt/nas/host-ops/openchq/pb998/corroboration.txt) runs five selection mutants against the 37 air
pins that import air.mjs and are runnable under _only.mjs - zero new reactions, air.mjs md5
85631b35d15abcb63d741dd8a7dab5e7 pre==restored.

Four mutants, and the arm sets they must red - PREDICTED here, MEASURED by the run (a set that comes
back different is a battery bug to fix before the row quotes it):

  M-1-piece-kind-blanked    the piece branch returns an empty kind, so every strike reads nibble 0
                            -> all eight arms red: the five kind arms lose their nibble, the x-seam
                            and enemy-filter arms lose the piece they were meant to find, and the
                            piece-beats-site arm loses the unit over the city.
  M-2-site-priority         a site is consulted before the piece, so a unit standing on an enemy
                            city is targeted AS THE CITY -> (pb998-piece-beats-site) only; the open
                            cell arms find no site and fall through to the piece unchanged.
  M-3-x-wrap-drop           the click's x is no longer wrapped at the map seam, so a target one cell
                            past the east edge finds nothing -> (pb998-x-wrap-target) only; every
                            other arm targets an in-range x where the wrap was a no-op.
  M-4-enemy-filter-drop     the piece search stops requiring an enemy, so the friendly aircraft
                            stacked on the cell is read as the target -> (pb998-enemy-only-filter)
                            only; the other arms have no friendly piece on their target cell.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output. Every mutant
restores web/server/air.mjs byte-for-byte; the md5 line (pre==restored, printed on its own line
before the comparison, the #19018 nit shape) and the worktree dirty-set check bind each row. The
#19283/#19284 contract header and dirty(before)=0 / dirty=0 bind the run.

Usage:  python3 web/test/mutants/pb998_mission_target_kind_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb998_mission_target_kind_mutants", env_prefix="PB998")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb998_mission_target_kind.mjs"
AIR = "web/server/air.mjs"

# Anchors, each verified count==1 in web/server/air.mjs at cut time.
M1_OLD = '  if (piece) return String(piece.kind ?? "");'
M1_NEW = '  if (piece) return "";  // PB-998 M-1: the target\'s kind is blanked'

M2_OLD = '  if (piece) return String(piece.kind ?? "");'
M2_NEW = ('  if (piece) { const _s = (match.sites || []).find((entry) => entry && Number(entry.x) === x '
          '&& Number(entry.y) === Number(at.y)); if (_s) return String(_s.kind ?? ""); '
          'return String(piece.kind ?? ""); }  // PB-998 M-2: a site beats the piece')

M3_OLD = '  const x = ((Number(at.x) % CELL_W) + CELL_W) % CELL_W;'
M3_NEW = '  const x = Number(at.x);  // PB-998 M-3: the map\'s x seam is not wrapped'

M4_OLD = '    (unit) => unit && unit.side !== side && Number(unit.x) === x && Number(unit.y) === Number(at.y),'
M4_NEW = '    (unit) => unit && Number(unit.x) === x && Number(unit.y) === Number(at.y),  // PB-998 M-4: the enemy-only filter is gone'

A = "pb998-cruiser-nibble-eight"
B = "pb998-carrier-nibble-nine"
C = "pb998-submarine-nibble-seven"
D = "pb998-infantry-nibble-one"
E = "pb998-tank-nibble-two"
F = "pb998-x-wrap-target"
G = "pb998-enemy-only-filter"
H = "pb998-piece-beats-site"

MUTANTS = [
    ("M-1-piece-kind-blanked", AIR, M1_OLD, M1_NEW, [A, B, C, D, E, F, G, H]),
    ("M-2-site-priority", AIR, M2_OLD, M2_NEW, [H]),
    ("M-3-x-wrap-drop", AIR, M3_OLD, M3_NEW, [F]),
    ("M-4-enemy-filter-drop", AIR, M4_OLD, M4_NEW, [G]),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb998_mission_target_kind.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb998-[a-z0-9-]+)\)", out)


def main():
    print("pb998 battery contract #19283 #19284: clean tree first, each mutant red on exactly its "
          "declared arm set, air.mjs md5 pre==restored on its own line, dirty(before)=0 and dirty=0")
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

    final = dirty_set()
    print("dirty(after)=%d" % len(final))
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB998_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
