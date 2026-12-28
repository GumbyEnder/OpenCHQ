#!/usr/bin/env python3
"""PB-1052 mutant battery: the lake tank's strength change has teeth (card AC3).

Subject: web/test/nodes/pb1052_lake_tank_attrition.mjs — the STRENGTH CHANGE of a TANK on the
one-cell inland lake (78,41), the strength half of the card's arm (b). The tank-skip mutant turns
the arm RED on BOTH legs (the control must be green first); the pin's arm set must be exactly ["B"]
from each leg, so a failure in some other arm cannot masquerade as the kill.

The shared door, measured and flagged under PM ruling #20081 (PB-1051's M-A precedent):
  * ANCHOR SHARE — this battery's anchor line, move.mjs:1050 `if (!piece || isAircraft(piece))
    continue;`, is the IDENTICAL string pb1022's M-1 anchors (its edit removes the air term; mine
    adds a tank term). The two edits are disjoint, the arm sets are disjoint ({A} vs {B}), and the
    anchor resolves uniquely at base 3368367 (grep -c = 1, verified this census).
  * CROSS-PIN FOOTPRINT — the tank-skip mutant ALSO reddens pb230_nuke_strike's wasteland tank arms
    (pb230 seats tanks on wasteland, rate 1, no floor, the destroy branch — a nuke pin whose tank
    pieces are incidental). That is the WASTELAND instance, already graded by pb230; the LAKE instance
    (rate 0.5, floored, no kill at 100) is dark, and pb1052 adds it. Measured: pb480 / pb714 /
    pb813 / pb676 / pb1022 stay GREEN under the mutant (they grade infantry, or no strength, on the
    lake). This battery grades only pb1052 (M-1 -> ["B"]); pb230 is cited, not re-owned.

Driver: _harness.py's battery() parses the one invocation contract (--worktree PATH / --log PATH,
or PB1052_WT / PB1052_LOG) and returns (worktree, log). The battery mutates the GIVEN worktree in
place and restores each file's md5, so run it against a tree you own (the PB-967/968 lesson: a
battery that mutates a tree another agent is building in is how a 501-node suite came back red for
someone else's reasons).

Both legs (PM ruling #19893): the pin is pure, so it is graded twice — the standalone harness
(`node web/test/nodes/_only.mjs <pin>`, no ctx) and the in-suite leg
(`OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs`, full ctx). The kill must land on both.

M-1 tank-attrition-skip (move.mjs:1050): tanks spared terrain attrition -> arm B. The skip makes
attritionStep skip tanks, so the crossing tank pays 0 lake drains (strength stays 100, not 99.5) and
the parked tank pays 0 in 5 rounds (stays 100, not 97.5). Measured red shape:
  "B: the crossing tank paid 0 lake drains, not exactly 1 ... | B: the crossing tank's strength is
   100, not max - rate = 99.5 | B: the parked tank paid 0 lake drains in 5 rounds, not 5 ... |
   B: the parked tank's strength is 100, not max - 5*rate = 97.5"
  -> arm set ["B"] on both legs.

Label discipline: the pin and this file render the label token-free (PM ruling #19893), so the
ledger scan stays at the counted hits.

Run: python3 web/test/mutants/pb1052_lake_tank_attrition_mutants.py --worktree <repo>
"""
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from _harness import battery, refuse_self_mutation

PINS = ["pb1052_lake_tank_attrition.mjs"]
MOVE_REL = "web/server/move.mjs"
# move.mjs:1050, the ONLY kind gate in attritionStep — the identical line pb1022's M-1 anchors
# (shared door, flagged under #20081; disjoint edit, disjoint arm set {A} vs {B}).
SKIP_ATTRITION_OLD = "    if (!piece || isAircraft(piece)) continue;"
SKIP_ATTRITION_NEW = ("    if (!piece || isAircraft(piece) || piece.kind === \"tank\") "
                      "continue; // MUTANT M-1: tanks spared terrain attrition (PB-1052 battery)")

# name, relative path, old, new, arms that must turn red
MUTANTS = [
    ("M-1-tank-attrition-skip", MOVE_REL, SKIP_ATTRITION_OLD, SKIP_ATTRITION_NEW, ["B"]),
]


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def dirty_set(root):
    out = subprocess.run(["git", "-C", str(root), "status", "--porcelain"],
                         capture_output=True, text=True, check=True).stdout
    return {line.strip() for line in out.splitlines() if line.strip()}


def run_leg(cmd, env_extra):
    """Return (rc, stdout, stderr) for one leg, with the data root removed from env."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)  # PB-1051: force the bundled board; facts are root-invariant
    env.update(env_extra)
    proc = subprocess.run(cmd, capture_output=True, text=True, env=env,
                          cwd=str(WT), timeout=300)
    return proc.returncode, proc.stdout, proc.stderr


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message: 'A: ... | B: ...' -> ['A', 'B']."""
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([A-E]):", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def standalone_arms(out):
    """The arm set of one standalone leg. The pin collects every red arm and throws ONCE with
    them joined, so the first `Error:` line carries the whole set."""
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def insuite_arms(out):
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line (em dash,
    on STDOUT via run.mjs's console.log); the `node test failed:` line goes to stderr and the
    tally line carries no arm."""
    for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def main():
    global WT, LOG
    WT, LOG = battery("pb1052_lake_tank_attrition_mutants", env_prefix="PB1052")
    refuse_self_mutation("pb1052_lake_tank_attrition_mutants.py", PINS, MUTANTS)
    base_dirty = dirty_set(WT)
    results = []

    # M-0 control first: the control must be green before a kill means anything (card AC3).
    ok, note = True, ""
    for pin in PINS:
        rc, out, err = run_leg(["node", "web/test/nodes/_only.mjs", pin], {})
        if rc != 0:
            ok, note = False, f"{pin} standalone control is RED (rc={rc}): {(err or out)[:200]}"
            break
        rc, out, err = run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})
        if rc != 0:
            ok, note = False, f"{pin} in-suite control is RED (rc={rc}): {(err or out)[:200]}"
            break
        if not re.search(r"^PB1052_LAKE_TANK_ATTRITION_OK.*$", out, re.M):
            ok, note = False, f"{pin} standalone control produced no token"
            break
    results.append(("M0-control", [], ok, note or "control green on both legs, token present"))
    print(f"  M0-control  {'PASS' if ok else 'FAIL'}  {note}")

    for name, rel, old, new, want in MUTANTS:
        path = WT / rel
        text = path.read_text()
        if text.count(old) != 1:
            results.append((name, want, False, f"anchor occurs {text.count(old)}x at base, expected 1"))
            print(f"  {name}  FAIL  anchor occurs {text.count(old)}x at base, expected 1")
            continue
        before = md5(path)
        path.write_text(text.replace(old, new))
        after_mutate = md5(path)
        mutated = after_mutate != before
        reasons = [] if mutated else ["mutant left the file unchanged (anchor did not apply)"]

        # Both legs: the kill must land on the standalone harness AND in-suite.
        s_rc, s_out, s_err = run_leg(["node", "web/test/nodes/_only.mjs", PINS[0]], {})
        s_arms = standalone_arms(s_out + s_err)
        if s_rc == 0:
            reasons.append("standalone leg stayed GREEN (mutant has no teeth)")
        if sorted(set(s_arms)) != sorted(want):
            reasons.append(f"standalone red set {sorted(set(s_arms))} != expected {sorted(want)}")

        i_rc, i_out, i_err = run_leg(["node", "web/test/run.mjs"],
                                     {"OPENCHQ_NODES_ONLY": PINS[0]})
        i_arms = insuite_arms(i_out)
        if i_rc == 0:
            reasons.append("in-suite leg stayed GREEN (mutant has no teeth)")
        if sorted(set(i_arms)) != sorted(want):
            reasons.append(f"in-suite red set {sorted(set(i_arms))} != expected {sorted(want)}")

        # Restore. The battery owns this file and nothing else, so the tree must be exactly the
        # mutated file gone again — the PB-805 lesson.
        path.write_text(text)
        restored = md5(path) == before
        if not restored:
            reasons.append("file did not restore to its base md5")
        dirty = dirty_set(WT) - base_dirty
        if dirty:
            reasons.append(f"tree left dirty: {sorted(dirty)}")

        ok = not reasons
        note = ("; ".join(reasons) if reasons else
                f"red on both legs ({'+'.join(want)}); md5 "
                f"{before[:8]}->{after_mutate[:8]}->{md5(path)[:8]}")
        results.append((name, want, ok, note))
        print(f"  {name}  {'PASS' if ok else 'FAIL'}  {note}")

    failed = [r for r in results if not r[2]]
    if LOG:
        log_path = pathlib.Path(LOG)
        log_path.parent.mkdir(parents=True, exist_ok=True)
        log_path.write_text("\n\n".join(
            "%s arms=%s %s :: %s" % (n, a, "PASS" if ok else "FAIL", note)
            for n, a, ok, note in results), encoding="utf-8")
        (log_path.parent / "results.json").write_text(json.dumps(
            [{"mutant": n, "arms": a, "pass": ok, "note": note}
             for n, a, ok, note in results], indent=2), encoding="utf-8")
    print(f"\nPB1052_MUTANTS {'OK' if not failed else 'FAIL'} "
          f"({len(results) - len(failed)}/{len(results)} mutants), log: {LOG or '(none)'}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())