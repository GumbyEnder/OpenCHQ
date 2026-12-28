#!/usr/bin/env python3
"""PB-1038 mutant battery - the buy window after a capital loss, and the 8-bit timer truncation.

PB-1038's subject is what the port does as coded at base 3368367 in the buy window after a
capital falls (PB-684(3), PB-589 deviation 3): no lockout keyed on capital loss exists - the
doors are the round's own ordering (tick.mjs:163), the match-over guard the win check trips on
the same tick when the LAST capital falls (economy.mjs:328, tick.mjs:311-355), the per-site
readiness timer priced through a divisor that just dropped (readiness.mjs:99-108), and the
unbounded integer store at readiness.mjs:182 where the original's store is a byte at 0x10ae
that truncates above 255 (decompiled.c:25987). The pin pb1038_buy_window_capital_loss_timer_
truncation.mjs labels every arm "remake characterization; PB-684(3) open, not confirmed from
the exe" (the card's dictated label).

Arms (the pin collects failures, so the red set is exact):
  A  a buy on the round of the capital loss (pre-tick, capital intact): succeeds, charged the
     row's own price, tired the build site with the intact divisor - readyRound 5 (card arm (a)).
  B  a buy on the next round (post-tick): B1 after a non-fatal loss (Tokyo falls) - divisor
     4 -> 3, cooldown lengthened 5 -> 7; B2 after the fatal loss (all three) - refused "The
     match is over.", cash and pieces untouched (card arm (b)).
  C  the capital door writes no lockout: the capture leaves the capital's timer untouched and
     the capturer buys at the just-captured capital at once (card arm (c) - as coded, no
     capital-loss lockout exists; the type-3/4 door is pb155's, cited not re-graded).
  D  no counter wraps at 256 as coded: the caps=1 / pool-2 / 20b window stores 266 unbounded
     where the exe's byte store would hold 266 & 0xff = 10 (card arm (d)).

Four mutants, each restoring a plausible defect, and the EXACT arm set each one must red
through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's
arm-set equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the
arm's own prefix in the joined failure message, not a token found anywhere in the output.

  M-1 divisor-blind              capitalDivisor stops counting owned capitals (readiness.mjs
                                 :107): the price term no longer shrinks with the loss. Arm A's
                                 intact-divisor timer (5) becomes 20 and arm B1's dropped-divisor
                                 timer (7) becomes 20 with the divisor assertions red too: A + B
                                 red. Arm C grades the lockout's ABSENCE (no divisor or timer
                                 value asserted), arm D's fixture has zero capitals so its
                                 divisor is 1 either way: both stay green. Set: A, B.
  M-2 over-guard-off             the match-over refusal in buy() is removed (economy.mjs:328):
                                 the fatal loss no longer closes the window. Arm B2's refusal
                                 turns into a successful buy at Leningrad, charged and filed:
                                 B red. The other arms buy while the match is running, where
                                 the guard is inert: A, C, D stay green. Set: B.
  M-3 capital-capture-timer      the capture handler's type test widens to capitals
                                 (economy.mjs:626): a fallen capital takes the 15-round
                                 capture timer. Arm C's "the capture wrote no timer" goes red
                                 AND the capturer's at-once buy is now refused by the unready
                                 door: C red. Arm A captures nothing; arm B1 no longer asserts
                                 the capital's timer (pb155's door) and B2's refusal fires
                                 before the pool: A, B, D stay green. Set: C.
  M-4 eight-bit-truncate         the pool store masks the timer to the exe's byte
                                 (readiness.mjs:182, `& 0xff`): 266 stores as 10. Arm D's
                                 unbounded-store assertions all go red. Every other arm's
                                 timers (5, 7, 13) are below 256, so the mask is a no-op on
                                 them: A, B, C stay green. Set: D.

The coupling, honestly: arms A and B1 read the SAME divisor line through their respective buys
- A's only non-vacuous content (the intact-divisor timer) and B1's (the post-loss divisor) are
one door, so no single-lever mutant moves one without the other; M-1's measured set {A, B} is
carried as measured and flagged per PB-1037 / PM ruling #20081. Every arm goes red under at
least one mutant (A <- M-1, B <- M-1 + M-2, C <- M-3, D <- M-4) and the three other levers
have distinct exact sets. A strict one-mutant-per-arm bijection would require a different arm
set, which the card's arms (a)-(d) do not admit. The ship record carries this in the honest
list. Arm C's exact post-buy timer (measured 14 = round 1 + 13) is census, not assertion, for
the same reason: asserting it would drag C into M-1's door and widen M-1 to {A, B, C}.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/readiness.mjs   return Math.max(1, capitalBase + capitals);
  web/server/economy.mjs     if (match.over) return { error: "The match is over." };
  web/server/economy.mjs     if (type === 3 || type === 4) {
  web/server/readiness.mjs   entry.readyRound = exempt && CAPITAL_TYPES.has(Number(entry.type)) ? 0 : readyAt;

Darkness (AC1): the census /mnt/nas/host-ops/openchq/pb1038/probe-nodata.stdout and
probe-extract.stdout (both roots, rc=0, root-invariant for every asserted fact). pb155_capture
grades the type-3/4 capture timer and its buy gate; pb1023 arm C-iii grades the over-guard
refusal on a hand-set over=true; pb147_buy_over grades the page-side lock; pb403/pb406/
capital_win grade the win chain; pb589_readiness_exe grades the divisor arithmetic on a
hand-built fixture with every timer under 256; pb154_readiness grades the formula and the 20b
scaling (base 266 over count 7/8 -> 38, never stored above 255); pb292 grades the divisor
direction; pb371_buy_flow grades buy mechanics. No pin drives a REAL capital capture into the
buy window, grades the capturer's at-once buy at a just-captured capital, or stores a pooled
timer above 255 - those are the dark arms this battery's pin adds.

Pins:   pb1038_buy_window_capital_loss_timer_truncation.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1038_buy_window_capital_loss_timer_truncation_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA and the real account database is never opened (run.mjs owns a
throwaway mkdtemp store per process). The pin's facts are root-invariant - the bundled board
and the extract give the same 1942 rows and the same timers (measured both ways, the probe
logs; the only root difference is the 2023 capital ids, which the pin does not grade) - so the
legs grade without it.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1038_buy_window_capital_loss_timer_truncation_mutants", env_prefix="PB1038")

PINS = ["pb1038_buy_window_capital_loss_timer_truncation.mjs"]
READINESS_REL = "web/server/readiness.mjs"
ECONOMY_REL = "web/server/economy.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
DIVISOR_OLD = "  return Math.max(1, capitalBase + capitals);"
DIVISOR_BLIND = "  return Math.max(1, capitalBase); // MUTANT M-1: capitals stop counting"
OVERGUARD_OLD = '  if (match.over) return { error: "The match is over." };'
OVERGUARD_OFF = "  /* MUTANT M-2: the over-guard removed */"
CAPTURE_TYPE_OLD = "      if (type === 3 || type === 4) {"
CAPTURE_TYPE_WIDE = "      if (type === 1 || type === 2 || type === 3 || type === 4) { // MUTANT M-3: capitals take the capture timer too"
STORE_OLD = "    entry.readyRound = exempt && CAPITAL_TYPES.has(Number(entry.type)) ? 0 : readyAt;"
STORE_TRUNCATE = "    entry.readyRound = (exempt && CAPITAL_TYPES.has(Number(entry.type)) ? 0 : readyAt) & 0xff; // MUTANT M-4: the exe's byte store"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-divisor-blind", READINESS_REL, DIVISOR_OLD, DIVISOR_BLIND, ["A", "B"]),
    ("M-2-over-guard-off", ECONOMY_REL, OVERGUARD_OLD, OVERGUARD_OFF, ["B"]),
    ("M-3-capital-capture-timer", ECONOMY_REL, CAPTURE_TYPE_OLD, CAPTURE_TYPE_WIDE, ["C"]),
    ("M-4-eight-bit-truncate", READINESS_REL, STORE_OLD, STORE_TRUNCATE, ["D"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so no real account store is opened;
    the pin's facts are root-invariant, so the bundled board grades identically. The caller
    controls OPENCHQ_NODES_ONLY per leg."""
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
    refuse_self_mutation("pb1038_buy_window_capital_loss_timer_truncation_mutants", PINS, MUTANTS)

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
    print("PB1038_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())