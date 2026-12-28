#!/usr/bin/env python3
"""PB-1031 mutant battery - the within-round order resolution between the two sides.

PB-1031's subject is how the REMAKE resolves both seats' orders inside one round, pinned so a
later DOSBox answer (PB-256: simultaneous / initiative / fixed side - room 9398, open, not
confirmed from the exe) shows up as a deliberate red. The pin
pb1031_within_round_order_resolution_between_sides.mjs labels every arm
"remake characterization; PB-256/257 open, not confirmed from the exe" (the card's dictated
label, rendered token-free - the card's wording carries no ledger token).

Arms (the pin collects failures, so the red set is exact):
  A  two opposing land moves into one empty cell on UNEQUAL paths (blue 2 steps, red 1), blue
     first in the array. As coded the SHORTER path walks first: red occupies the cell, blue
     completes as ENGAGE in place (PB-097b). The order is path length, not array slot, not side.
  B  a mutual attack in the same round (blue 100 vs red 15, adjacent), blue first. Both fire; the
     strength writes land in piece-array order (blue's write first, red to 0; the doomed red STILL
     fires its own shot); the final state is order-invariant.
  C  the seat order swapped on EQUAL 1-step paths. As coded the outcome swaps with the match.pieces
     order - [blue,red] -> blue occupies, [red,blue] -> red occupies. No side bias; the occupant is
     whoever sits first in the array.

Three mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 walk-length-order-reversed   the walkQueue sort flips to LONGEST path first
                                  (move.mjs). Arm A's unequal paths (2 vs 1) now walk blue-first:
                                  blue takes one step, red arrives cleanly, no engage - A red. Arm
                                  C is a pure tie (1 vs 1), so a reversed comparator still returns
                                  0 and the stable sort keeps array order - C stays green. Arm B
                                  never walks - green. Set: A.
  M-2 strength-write-order-reversed  the hits APPLY loop iterates in reverse (combat.mjs). The hit
                                  collection order is unchanged, so Arm B's two shots still both
                                  fire, but the log now records red's write first - B's write-order
                                  assertions red. Arms A/C never call resolve() - green. Set: B.
  M-3 side-tiebreak-walk-order     the walkQueue sort gains a side tiebreak that puts blue first on
                                  equal path lengths (move.mjs). Arm C's [red,blue] tie now walks
                                  blue-first instead of red-first, so the occupant stops tracking
                                  the array order - C red. Arm A's paths differ (2 vs 1), so the
                                  length comparator decides before the tiebreak - A stays green.
                                  Arm B never walks - green. Set: C.

Why these three levers: the within-round order has exactly two deciders - path length (move) and
piece-array position (move ties and combat writes) - and no seat/side/piece-id term. M-1 inverts
the move decider, M-2 inverts the write decider, M-3 injects the side term the remake does NOT
have (the defect a fixed-side original would imply). Each is the smallest change that flips exactly
one arm's graded fact, so the red sets are 1:1 and no arm rides another's mutant.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/move.mjs    .sort((a, b) => a.path.length - b.path.length);   (the walkQueue sort)
  web/server/combat.mjs  for (const hit of hits) {                          (the strength-write loop)

Pins:   pb1031_within_round_order_resolution_between_sides.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1031_within_round_order_resolution_between_sides_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the pin grades on the server's bundled board and the real
account database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1031_within_round_order_resolution_between_sides_mutants", env_prefix="PB1031")

PINS = ["pb1031_within_round_order_resolution_between_sides.mjs"]
MOVE_REL = "web/server/move.mjs"
COMBAT_REL = "web/server/combat.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
WALK_OLD = ".sort((a, b) => a.path.length - b.path.length);"
WALK_NEW_REV = ".sort((a, b) => b.path.length - a.path.length); // MUTANT M-1: the longest path walks first"
WALK_NEW_TIE = '.sort((a, b) => a.path.length - b.path.length || (a.side === b.side ? 0 : a.side === "blue" ? -1 : 1)); // MUTANT M-3: blue wins path-length ties'
HITS_OLD = "for (const hit of hits) {"
HITS_NEW_REV = "for (const hit of hits.slice().reverse()) { // MUTANT M-2: strength writes applied in reverse collection order"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-walk-length-order-reversed", MOVE_REL, WALK_OLD, WALK_NEW_REV, ["A"]),
    ("M-2-strength-write-order-reversed", COMBAT_REL, HITS_OLD, HITS_NEW_REV, ["B"]),
    ("M-3-side-tiebreak-walk-order", MOVE_REL, WALK_OLD, WALK_NEW_TIE, ["C"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the bundled board is used and the
    real account database is never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_standalone(pin):
    return run_leg(["node", "web/test/nodes/_only.mjs", pin], {}, timeout=300)


def run_in_suite(pin):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message: 'A: ... | C: ...' -> ['A', 'C']."""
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
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line (em dash);
    the `node test failed:` line repeats the same msg and the tally line carries no arm."""
    for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT file.
    refuse_self_mutation("pb1031_within_round_order_resolution_between_sides_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - the pin green through both legs on the clean tree, no arms.
    s_rc, s_out = run_standalone(PINS[0])
    i_rc, i_out = run_in_suite(PINS[0])
    s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
    m0_ok = s_rc == 0 and i_rc == 0 and not s_arms and not i_arms
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, s_out, i_rc, i_arms, i_out)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            s_rc, s_out = run_standalone(PINS[0])
            i_rc, i_out = run_in_suite(PINS[0])
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
        want = sorted(set(arms_wanted))
        standalone_red = s_rc != 0 and s_arms == want
        insuite_red = i_rc != 0 and i_arms == want
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        if standalone_red and insuite_red and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ") | " + md5_line
        else:
            reasons = []
            if not standalone_red:
                reasons.append("standalone not red on the arm set (rc=%s arms=%s)" % (s_rc, s_arms))
            if not insuite_red:
                reasons.append("in-suite not red on the arm set (rc=%s arms=%s)" % (i_rc, i_arms))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc,
                     "standalone rc=%s\n%s\nin-suite rc=%s\n%s" % (s_rc, s_out, i_rc, i_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1031_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())