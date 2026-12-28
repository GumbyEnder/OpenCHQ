#!/usr/bin/env python3
"""PB-1051 mutant battery - the 2023 opening capital ownership and the readiness timer width.

PB-1051's subject is what the port does as coded at base 3368367 at the 2023 opening (the card
written from PB-1038's honest-1 note): openMatch rolls the two capitals on the UNSEEDED board
(match.mjs:373-389 -> capitalSetFor -> rollCapitals), seedOwners re-draws the rolled set on the
SEEDED board and writes the subtypes (economy.mjs:211-220, PB-607's door), applyOpeningDeal keeps
the drawn capitals with their drawn side (economy.mjs:228, deal.mjs:147-169), and the live room
seeds at open (lobby.mjs:3368) - so a live 2023 opens with both capitals HELD and divisor 2. The
readiness timer on the real board: peacetime r0 writes nothing (readiness.mjs:149, PB-245b's cold
war); wartime seeded (divisor 2) the tank timer is 53; the bare-open window (divisor 1) reaches
533 and stores it unbounded (readiness.mjs:178-184) - the >255 subject of PB-684(3), which no pin
at base stores on a real board. The 2023 set is two, so one capture ends the match (checkWin,
tick.mjs:116) and the capital takes no capture timer and pays no reward (economy.mjs:626-633,
PB-155's type door). The pin pb1051_2023_opening_capital_ownership.mjs labels every arm
"remake characterization; PB-1038 honest-1 open, not confirmed from the exe" (the card's dictated
label); whether the exe's 2023 start does the same is not confirmed from the exe, DOSBox leg owed.

Arms (the pin collects failures, so the red set is exact):
  A  the opening ownership flip: bare openMatch - rolled set, two rows drawn blue/red, every
     capital unheld (owner null), untyped (subtype 4), ready, no row owner, checkWin null,
     divisor 1/1; after seedOwners - every capital held by its drawn side, subtype 1/2, ready,
     divisor 2/2, checkWin null, deal.capitals agrees (card arm (a)).
  B  the peacetime r0 writes nothing: 2023 opens in the cold-war peace, poolReadiness at the
     blue capital returns rounds 0 / peace true / no site written, the capital's timer untouched
     (card arm (b), first half).
  C  the timer width: C1 wartime seeded - the real board's tank timer stays under 256 (the
     seeded divisor 2 is arm A's assertion; measured 53, census); C2 the bare-open window -
     divisor 1, the timer exceeds 255 (measured 533, census) and stores unbounded, not masked
     to the exe's byte (card arm (b), second half).
  D  a capital changing hands: D1 2023 wartime - red on the blue capital captures it, the match
     ENDS on that one capture, no capture timer, no capture_reward; D2 contrast 1942 - the same
     single capture on Berlin is not decisive, same no-timer door (card arm (c)).

Four mutants, each restoring a plausible defect, and the EXACT arm set each one must red
through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's
arm-set equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the
arm's own prefix in the joined failure message, not a token found anywhere in the output.

  M-A subtype-write-off           the PB-607 subtype write is removed from seedOwners
                                 (economy.mjs:219): the re-draw still runs, but the served
                                 capitals stay subtype 4. Arm A's post-seed subtype/divisor
                                 facts go red AND arm D's capital is now a type-4 site, so the
                                 capture handler writes it a timer and a reward: A + D red.
                                 Arm B grades the peace skip (untouched); arm C1's width
                                 assertion survives (divisor 1 prices 533 over count 5 -> 107,
                                 still under 256) and C2's bare-open window never seeds: both
                                 stay green. Set: A, D.
  M-B peace-skip-off              the peacetime write-skip in poolReadiness is removed
                                 (readiness.mjs:149): the peacetime r0 now prices and WRITES.
                                 Arm B's rounds-0/peace/no-write/untouched assertions all go
                                 red. Arms A/C/D are not in peacetime at the graded moment or
                                 never call poolReadiness: A, C, D stay green. Set: B.
  M-C scale-weakened              the 80/3 price scaling weakens to 30/3 (readiness.mjs:163):
                                 the 20b tank scales to 200 instead of 266. Arm C2's above-255
                                 assertion goes red (200) and so does its byte-mask assertion;
                                 arm C1's under-256 assertion survives (100 over count 5 -> 20),
                                 arm B is peacetime (skip intact), arms A/D never price: C red.
                                 Set: C.
  M-D capture-timer-wide          the capture handler's type test widens to every non-oil type
                                 (economy.mjs:627, `type !== 5`): a fallen capital takes the
                                 15-round capture timer and pays the reward. Arm D's no-timer
                                 and no-reward assertions go red on BOTH the 2023 arm and the
                                 1942 contrast: D red. No other arm captures: A, B, C stay
                                 green. Set: D.

The coupling, honestly: arms A and D read the SAME door - the PB-607 subtype write - because A
grades its output (subtype 1/2, divisor 2) and D's capture arm needs the written type to grade
the capital's no-timer door, so no single-lever mutant moves one without the other; M-A's
measured set {A, D} is carried as measured and flagged per PB-1037 / PM ruling #20081. Every arm
goes red under at least one mutant (A <- M-A, B <- M-B, C <- M-C, D <- M-A + M-D) and the three
other levers have distinct exact sets. Arm C's exact timers (53, 533) are census, not assertion,
for the same reason pb1038 kept its arm C value-free: asserting them would drag C into M-A's
divisor door and widen M-A; C grades the width, not the value. A strict one-mutant-per-arm
bijection would require a different arm set, which the card's arms (a)-(d) do not admit.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/economy.mjs      applyCapitalSubtypes(match);
  web/server/readiness.mjs    if (peaceActive(match)) return { round, rounds: 0, sites: [], peace: true };
  web/server/readiness.mjs    const scaled = Math.floor((billions * priceScaleNumerator) / priceScaleDenominator);
  web/server/economy.mjs      if (type === 3 || type === 4) {

Darkness (AC1): the census /mnt/nas/host-ops/openchq/pb1051/probe-bundled.stdout and
probe-extract.stdout (both roots, rc=0, root-invariant on every asserted fact; the two extract
paths the host names - /mnt/nas/projects and /mnt/nas/Projects - are byte-identical, md5
verified). pb618_endgame grades the 2023 launch draw at seed 7702 (the re-draw and write doors);
pb656_deal grades post-seed 2023 ownership over seeds 1-20 and the file years' round-0 owner
hashes; capital_open grades 1918/1942/1986 round-0 ownership (its 2023 arm grades label-site
agreement only); pb155_capture grades the type-3/4 capture timer/reward door; pb245_peace AC2
grades the peacetime write-skip on a hand-built fixture; pb154/pb292/pb589 grade the formula and
divisor on hand-built fixtures with every timer under 256; pb403/pb406/capital_win grade the win
chain. No pin grades the 2023 opening ownership FLIP (pre-seed neutral -> seeded held), the
divisor or timer width on the REAL 2023 board, a timer stored above 255 on a real board at base,
or a 2023 capital capture through the real doors - those are the dark arms this battery's pin
adds. pb1038 (unmerged sibling) grades the >255 store on a hand-built 1942 fixture; its honest-1
is this card's premise and its 2023 ids (60/39 bundled, 41/53 extract) do not reproduce at this
base (measured: seed 1 draws 38/3, root-invariant).

Pins:   pb1051_2023_opening_capital_ownership.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1051_2023_opening_capital_ownership_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA and the real account database is never opened (run.mjs owns a
throwaway mkdtemp store per process). The pin's facts are root-invariant - the bundled board and
the extract give the same flip, the same widths and the same capture behaviour (measured both
ways, the probe logs) - so the legs grade without it.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1051_2023_opening_capital_ownership_mutants", env_prefix="PB1051")

PINS = ["pb1051_2023_opening_capital_ownership.mjs"]
ECONOMY_REL = "web/server/economy.mjs"
READINESS_REL = "web/server/readiness.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
SUBTYPE_OLD = "    applyCapitalSubtypes(match);"
SUBTYPE_OFF = "    /* MUTANT M-A: the PB-607 subtype write removed */"
PEACE_OLD = "  if (peaceActive(match)) return { round, rounds: 0, sites: [], peace: true };"
PEACE_OFF = "  /* MUTANT M-B: the peace write-skip removed */"
SCALE_OLD = "  const scaled = Math.floor((billions * priceScaleNumerator) / priceScaleDenominator);"
SCALE_WEAK = "  const scaled = Math.floor((billions * 30) / priceScaleDenominator); // MUTANT M-C: the 80/3 scaling weakened"
CAPTURE_OLD = "      if (type === 3 || type === 4) {"
CAPTURE_WIDE = "      if (type !== 5) { // MUTANT M-D: every non-oil type takes the capture timer"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-A-subtype-write-off", ECONOMY_REL, SUBTYPE_OLD, SUBTYPE_OFF, ["A", "D"]),
    ("M-B-peace-skip-off", READINESS_REL, PEACE_OLD, PEACE_OFF, ["B"]),
    ("M-C-scale-weakened", READINESS_REL, SCALE_OLD, SCALE_WEAK, ["C"]),
    ("M-D-capture-timer-wide", ECONOMY_REL, CAPTURE_OLD, CAPTURE_WIDE, ["D"]),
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
    """The arm prefixes of one joined failure message: 'A: ... | D: ...' -> ['A', 'D']."""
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
    refuse_self_mutation("pb1051_2023_opening_capital_ownership_mutants", PINS, MUTANTS)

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
    print("PB1051_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())