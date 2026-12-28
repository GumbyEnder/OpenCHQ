#!/usr/bin/env python3
"""PB-1035 mutant battery - the match.pieces insertion order the contested-cell tie rides on.

PB-1035's subject is the ORDER match.pieces is built in - the deal-time blue-block-then-red-block
construction (match.mjs:93-137) and the buy append at the END (economy.mjs:418) - pinned so a
later DOSBox answer (PB-256 lane: whether the original's piece table is seat-ordered, and which
seat wins an equal-length contested-cell tie) shows up as a deliberate red. The pin
pb1035_piece_insertion_order_and_tie_seat_bias.mjs labels every arm "remake characterization;
PB-256 open, not confirmed from the exe" (the card's dictated label).

Arms (the pin collects failures, so the red set is exact):
  A  1918/1942/1986: openingPieces(era) is EXACTLY the id sequence rebuilt from the dispositions
     rows - blue rows in order, then red rows in order, `<side>:open:<kind>:<serial>` - with no
     side interleaving; openMatch("1942") carries the same sequence at seeds 1942/1943/1944 (the
     builder takes no seed, so the deal order is seed-invariant by construction).
  B  2023 and 9999: openingPieces is the empty array and openMatch opens zero pieces at three
     seeds each - the years that deal SITES (2023) or nothing (9999, PB-502) rather than pieces.
  C  1942: a funded buy at an empty own site appends `<side>:infantry:1` at the END of the array
     with the whole deal block behind it untouched; the second seat's buy appends after the first
     (filing order), everything before the two buys still the deal block.

Three mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 deal-side-loop-reversed   the deal loop iterates ["red", "blue"] instead of ["blue", "red"]
                                 (match.mjs:103) - the defect a porter writes when the side order
                                 "gets flipped somewhere". Arm A's rebuilt blue-first sequence no
                                 longer matches (a red block leads), and the no-interleave check
                                 reds too: flat-out A red. Arms B (early-return eras, the loop is
                                 never reached) and C (its dealIds are captured AFTER openMatch,
                                 so a red-first deal is self-consistent; the buy still appends at
                                 the END) stay green. Set: A.
  M-2 2023-guard-removed        the `year === "2023"` empty-deal guard (match.mjs:95) is gone, so
                                 2023 falls through: openingForce("2023") is null, openingKinds
                                 falls back to the roster's infantry/cruiser, and the fixed
                                 four-piece opening is dealt. Arm B's length-0 assertions red on
                                 both the builder and openMatch: B red. Arm A grades capture eras
                                 (guard untouched) and arm C grades 1942 (guard untouched) - both
                                 stay green. Set: B.
  M-3 buy-unshift               the bought piece lands at the FRONT of the array (economy.mjs:418
                                 push -> unshift) - the defect a porter writes when the buy "should
                                 go to the top of the list". Arm C's last-slot, deal-block-behind
                                 and filing-order assertions all red: C red. Arms A and B never buy,
                                 so the deal order and the empty eras are untouched - both stay
                                 green. Set: C.

Why these three levers: the census found exactly three order facts the pins grade - the deal-time
side order (A), the two empty-deal eras (B), and the buy append position (C). One mutant per fact,
smallest change that flips exactly that fact, so the red sets are 1:1 and no arm rides another's
mutant. A crude "reverse the whole array" variant is deliberately not shipped: it reds A's
sequence AND C's tail together and blurs which insertion fact moved.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/match.mjs    const force = openingForce(year);\n  if (force) {\n    const out = [];\n
                         for (const side of ["blue", "red"]) {
                         (the 4-line block is unique - the bare side-loop line occurs 3x, the
                         openingForce line 1x)
  web/server/match.mjs    if (year === "2023") return [];
                         (the 2023 empty-deal guard)
  web/server/economy.mjs  match.pieces.push(piece);
                         (the only later append in the engine)

Darkness (AC2): the card's bot-vs-bot leg ran through the instrument before this battery was
written - tools/pb1035_tie_seat_probe.mjs (T-032 loop replicated, per-round tie scan) +
/mnt/nas/host-ops/openchq/pb1035/pb1035_scan_control.mjs (the arm-C fixture reds one tie group,
friendly stacks red zero, unequal paths red zero; PB1035_SCAN_CONTROL OK) + the 90-match window
under /mnt/nas/host-ops/openchq/pb1035/ (18 tie groups, all 1918 r5 cell (150,25), blue 18/18 -
the positional bias the deal order produces). The probe and the window are instruments; this pin
grades the insertion order itself.

Pins:   pb1035_piece_insertion_order_and_tie_seat_bias.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1035_piece_insertion_order_and_tie_seat_bias_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1035_piece_insertion_order_and_tie_seat_bias_mutants", env_prefix="PB1035")

PINS = ["pb1035_piece_insertion_order_and_tie_seat_bias.mjs"]
MATCH_REL = "web/server/match.mjs"
ECONOMY_REL = "web/server/economy.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
DEAL_OLD = ('  const force = openingForce(year);\n'
            '  if (force) {\n'
            '    const out = [];\n'
            '    for (const side of ["blue", "red"]) {')
DEAL_NEW = ('  const force = openingForce(year);\n'
            '  if (force) {\n'
            '    const out = [];\n'
            '    for (const side of ["red", "blue"]) { // MUTANT M-1: the deal emits the red block first')
GUARD_OLD = '  if (year === "2023") return [];'
GUARD_NEW = '  // MUTANT M-2: the 2023 empty-deal guard removed - 2023 falls through to the fixed opening'
PUSH_OLD = "  match.pieces.push(piece);"
PUSH_NEW = "  match.pieces.unshift(piece); // MUTANT M-3: the bought piece lands at the FRONT"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-deal-side-loop-reversed", MATCH_REL, DEAL_OLD, DEAL_NEW, ["A"]),
    ("M-2-2023-guard-removed", MATCH_REL, GUARD_OLD, GUARD_NEW, ["B"]),
    ("M-3-buy-unshift", ECONOMY_REL, PUSH_OLD, PUSH_NEW, ["C"]),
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
    refuse_self_mutation("pb1035_piece_insertion_order_and_tie_seat_bias_mutants", PINS, MUTANTS)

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
    print("PB1035_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())