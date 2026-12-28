#!/usr/bin/env python3
"""PB-1034 mutant battery - the three order states of two adjacent 1-strength infantry.

PB-1034's subject is the OUTCOME the remake codes for the Q80 case - two 1-strength infantry
adjacent, one-sided order - pinned so a later DOSBox answer (Q80, still open; PB-758 accepted)
shows up as a deliberate red by name. The pin pb1034_adjacent_one_strength_infantry_one_sided_order.mjs
labels every arm "remake characterization; Q80 open, not confirmed from the exe" (the card's
dictated label).

Arms (the pin collects failures, so the red set is exact):
  A  blue ordered to attack red (onto red's cell), red idle: the order completes as ENGAGE in the
     same round (PB-097b door, move.mjs:1383) - engage event, path cleared, no step - and the pair
     annihilates in round 1: two shots at the live damage rule, two destroyed, no survivor.
  B  blue ordered to move away (two steps), red idle: an engagement DOES happen as coded - blue
     steps one cell (the meter pays), the exchange fires in the stepping round while blue is still
     under way (a live path remains), and the pair annihilates in round 1.
  C  neither ordered: the stationary outcome - no engage event, no movement, fighting set by range
     alone; the pair exchanges in round 1 in piece-array order (blue's write logged first, the
     doomed red STILL fires), two destroyed, no survivor.

Three mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 completed-order-keeps-its-path  the ENGAGE completion does NOT empty the order's path
                                    (move.mjs:1125, `piece.path = [];` dropped from
                                    completeAsEngage) - the cells-differ inversion a porter writes
                                    when "a completed order keeps walking". The engage event, the
                                    no-step and the annihilation are untouched (resolve reads no
                                    paths), so arm A reds on its path-cleared assertion alone.
                                    Arms B (the away order never completes - its destination is
                                    empty, so completeAsEngage is never called) and C (no order)
                                    stay green. Set: A. NOTE: the engage event itself is NOT
                                    single-line-mutable for this case - the :1383 destination
                                    check and the :1505 enemy arm are redundant doors into the
                                    same completeAsEngage, and disabling either alone leaves the
                                    other firing (measured: the first M-1 draft at :1383 was a
                                    no-op and the pin stayed green).
  M-2 under-way-does-not-fire       a piece with a live path does not fire in resolve (combat.mjs:835,
                                    `if (underWay(attacker)) continue;` in the hits loop) - the
                                    defect a porter writes when "a moving unit can't shoot". Arm B
                                    reds: blue is under way at the exchange (path length 1), so it
                                    withholds its write; red's write kills blue alone and blue
                                    survives - the shot count, the two-destroyed and the
                                    no-survivor assertions all red. Arms A (the engage cleared the
                                    path - under way is false) and C (no path) stay green. Set: B.
  M-3 writes-reverse-array-order    the strength writes land in reverse array order (combat.mjs:835,
                                    hits -> hits.slice().reverse()) - pb1031's M-2 door, the defect
                                    a porter writes when the exchange "applies target-first". The
                                    outcome is order-invariant (both writes still land, both pieces
                                    still die), so only arm C's write-order assertion reds: the shot
                                    events now log red's write first. Arms A and B read the shots as
                                    a SET (find by pieceId), never by position, and stay green.
                                    Set: C.

Why these three levers: the census found exactly three order-side facts the card's arms grade -
the ENGAGE completion of an attack order (A), the exchange firing while the ordered piece is under
way (B), and the piece-array write order of the stationary exchange (C). One mutant per fact,
smallest change that flips exactly that fact, so the red sets are 1:1 and no arm rides another's
mutant. The mutual-annihilation OUTCOME (two shots, two destroyed, no survivor, round 1) is
asserted by all three arms but carries NO shipped 1:1 mutant - it is a shared fact, and any
outcome-flipping defect reds all three arms at once, which would blur which order fact moved. Its
teeth are corroboration, not battery: pb441 (removal at strength 60), pb211 a2 (a strength-1
shooter still fires), pb1031 arm B (write order + still-fires, unmerged lane). A crude
"make strength-1 pieces immortal" variant is deliberately not shipped for the same reason.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/move.mjs      piece.overrunBy = null;
                           piece.overrunCell = null;
                           piece.path = [];
                          (the head of completeAsEngage; the bare path-clear line occurs 4x,
                          the 3-line block 1x)
  web/server/combat.mjs    for (const hit of hits) {
                              const { attacker, target } = hit;
                          (the resolve hits loop; the two-line block is unique, the bare for-line 1x)

Darkness (AC1/AC2): the three card arms were driven through the real product path before this
battery was written - /mnt/nas/host-ops/openchq/pb1034/pb1034_probe.mjs (all three arms, plain
cells, metered fixture) and pb1034_probe2.mjs (arm B, the meter correction). Measured at base:
every arm resolves in round 1 with both pieces destroyed and no survivor, 20 damage per side
(the live infantry->infantry plain cell, read via damageFor, never a literal). Arm A additionally
emits the engage event and clears the path; arm B steps one cell (meter 80->60) and fires from
one cell out with a live path; arm C never moves and logs blue's write first. The probes are
instruments; this pin grades the outcomes themselves.

Pins:   pb1034_adjacent_one_strength_infantry_one_sided_order.mjs
  standalone: node web/test/nodes/_only.mjs pb1034_adjacent_one_strength_infantry_one_sided_order.mjs
  in-suite:   OPENCHQ_NODES_ONLY=pb1034_adjacent_one_strength_infantry_one_sided_order.mjs node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1034_adjacent_one_strength_infantry_one_sided_order_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the pin grades on the bundled board and the real account
database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1034_adjacent_one_strength_infantry_one_sided_order_mutants", env_prefix="PB1034")

PINS = ["pb1034_adjacent_one_strength_infantry_one_sided_order.mjs"]
MOVE_REL = "web/server/move.mjs"
COMBAT_REL = "web/server/combat.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
COMPLETE_OLD = ("  piece.overrunBy = null;\n"
                "  piece.overrunCell = null;\n"
                "  piece.path = [];")
COMPLETE_NEW = ("  piece.overrunBy = null;\n"
                "  piece.overrunCell = null;\n"
                "  // MUTANT M-1: the completed order keeps its path (the cells-differ inversion)")
HITS_OLD = ("    for (const hit of hits) {\n"
            "      const { attacker, target } = hit;")
UNDERWAY_NEW = ("    for (const hit of hits) {\n"
                "      const { attacker, target } = hit;\n"
                "      if (underWay(attacker)) continue; // MUTANT M-2: a piece under way does not fire")
FOR_OLD = "    for (const hit of hits) {"
FOR_NEW = ("    for (const hit of hits.slice().reverse()) { "
           "// MUTANT M-3: the writes land in reverse array order")

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-completed-order-keeps-its-path", MOVE_REL, COMPLETE_OLD, COMPLETE_NEW, ["A"]),
    ("M-2-under-way-does-not-fire", COMBAT_REL, HITS_OLD, UNDERWAY_NEW, ["B"]),
    ("M-3-writes-reverse-array-order", COMBAT_REL, FOR_OLD, FOR_NEW, ["C"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so no real account store is opened;
    the caller controls OPENCHQ_NODES_ONLY per leg."""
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
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line (em dash);
    the `node test failed:` line repeats the same msg and the tally line carries no arm."""
    for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT file.
    refuse_self_mutation("pb1034_adjacent_one_strength_infantry_one_sided_order_mutants", PINS, MUTANTS)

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
    print("PB1034_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
