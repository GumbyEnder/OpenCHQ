#!/usr/bin/env python3
"""PB-1023 mutant battery - the buy-then-abandon placement refund characterization
(PB-371), red exactly one arm each.

PB-1023's subject is what the remake does today with a seat's purse when a unit is
bought and its placement is then cancelled or abandoned (vault Dev Tasks PB-1023, card
assigned #19970, base 2641689). The charge+placement ordering is already owned in-tree by
pb371_buy_flow.mjs (the one-call charge, the refused buy, the arm handler), the
transition clear by pb919_buy_cursor_reset.mjs and the round-pass re-request by
pb182_placement_refresh.mjs; the dark seams this battery grades are the CANCEL side
(no pin reads clearCommand's `buying = null;` line) and the ABSENCE purse-neutrality
(neither t034_absence nor pb903_endgame_resign_door_guards reads `cash` - darkness probe
P-2/P-3: nothing in the census reds).

The pin pb1023_buy_then_abandon_placement_refund_characterization.mjs labels every arm
"remake characterization; PB-371 open (Manual p.28), not confirmed from the exe" - the
card's dictated label, rendered token-free per the standing rule (PM ruling #19893): the
ledger scan (tools/pb719-ledger.py:300) counts the two scanner tokens under web/test/**,
and neither token is written here or in the pin, so the counted hits do not move.

Arms (the pin collects failures, so the red set is exact):
  A  the buy charge, before placement completes (Manual p.28): arming (the mask request)
     is cash-neutral, and buy() drops the purse by exactly priceOf(infantry) and lands
     +1 piece in the same call.
  B  buy, then cancel explicitly, the purse as coded: the Escape branch is local (no
     send), clearCommand nulls the cursor and talks to neither server nor purse, and the
     buy body's only cash write is the debit - no refund branch.
  C  buy, then abandon, the purse and the pending unit's fate as coded: forfeit.mjs
     holds zero cash mentions, absenceEnd is cash-neutral on a rated room with no purse
     field in the result, and the match-over door refuses a buy before any charge.

Three mutants, one per arm. Each edits the product file the pin grades (the darkness
probe mutated the same three files) and restores it byte-for-byte; the EXACT arm set
each one must red through BOTH legs (standalone _only.mjs and the in-suite
OPENCHQ_NODES_ONLY ctx) - pb416's arm-set equality: rc != 0 AND the leg's red arms are
exactly the declared set, matched by the arm's own prefix in the joined failure message.
The three sets are disjoint singletons - no nesting to disclose.

  M-1 charge-off-by-one     economy.mjs:374 `seat.cash -= price;` -> `price - 1`: the
                            purse at the buy no longer equals the config price.
                            A red (the charge delta); B stays green (the buy body still
                            holds exactly one `cash -= price`-shaped debit - the regex
                            anchors on `price`, not the semicolon - and no increase);
                            C green (the forfeit and over-guard arms never reach the
                            debit). Set: A.
  M-2 cancel-keeps-cursor   app.js clearCommand(): the `buying = null;` line dropped:
                            an explicit Escape cancel leaves the build cursor armed.
                            B red (the dark seam); A green (no purse moves); C green
                            (forfeit and the over-guard are untouched). Set: B.
  M-3 forfeit-refunds       forfeit.mjs absenceEnd(): the decision gains a cash write
                            before its return: a seat that leaves is refunded.
                            C red (the dark seam: the cash-free module claim AND the
                            neutral decision both move); A green; B green (the buy body
                            and the app.js clear are untouched). Set: C.

All anchors occur exactly once at base 2641689 (verified before writing this row).

Pins:   pb1023_buy_then_abandon_placement_refund_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1023_buy_then_abandon_placement_refund_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant
is restored byte-for-byte with the file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the 1942 fixture grades on the bundled board (the same
fixture pb371 grades, measured green standalone at base without OPENCHQ_DATA) and the
real account database is never opened (run.mjs owns a throwaway mkdtemp store per
process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1023_buy_then_abandon_placement_refund_characterization_mutants",
                  env_prefix="PB1023")

PINS = ["pb1023_buy_then_abandon_placement_refund_characterization.mjs"]

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
CHARGE_OLD = "  seat.cash -= price;"
CHARGE_NEW = "  seat.cash -= price - 1; // MUTANT M-1: the charge is off by one (PB-1023 battery)"

CLEAR_OLD = "function clearCommand() {\n  selected = null;\n  buying = null;"
CLEAR_NEW = ("function clearCommand() {\n  selected = null;\n"
             "  // MUTANT M-2: the build cursor survives the clear (PB-1023 battery)")

FORFEIT_OLD = ('  return { status: "forfeit", kind: shape.kind, side, '
               'winner: forfeitWinner(side), endReason: named };')
FORFEIT_NEW = ('  if (room.match && room.match.sides && room.match.sides[side]) {\n'
               '    const s = room.match.sides[side];\n'
               '    if (Number.isFinite(s.cash)) s.cash += 10; // MUTANT M-3: a forfeit that refunds\n'
               '  }\n'
               + FORFEIT_OLD)

# (name, file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-charge-off-by-one", "web/server/economy.mjs", CHARGE_OLD, CHARGE_NEW, ["A"]),
    ("M-2-cancel-keeps-cursor", "web/public/app.js", CLEAR_OLD, CLEAR_NEW, ["B"]),
    ("M-3-forfeit-refunds", "web/server/forfeit.mjs", FORFEIT_OLD, FORFEIT_NEW, ["C"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the real account database is
    never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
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
    # PB-803: no row may edit a node it grades. Every row carries a product file.
    refuse_self_mutation("pb1023_buy_then_abandon_placement_refund_characterization_mutants",
                         PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - the pin green through both legs on the clean tree, no arms, and the
    # pin's own token on the standalone leg.
    s_rc, s_out = run_standalone(PINS[0])
    i_rc, i_out = run_in_suite(PINS[0])
    s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
    token = re.search(r"^PB1023_BUY_ABANDON_PURSE_OK.*$", s_out, re.M)
    m0_ok = (s_rc == 0 and i_rc == 0 and not s_arms and not i_arms and token is not None)
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s token=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, token.group(0) if token else "MISSING", s_out,
                    i_rc, i_arms, i_out)))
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
    print("PB1023_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())