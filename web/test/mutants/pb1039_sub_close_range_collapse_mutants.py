#!/usr/bin/env python3
"""PB-1039 mutant battery - the submarine-sighting aging and the close-range (d^2 <= 2) re-spot
collapse, as coded at base 3368367 (PB-782 §3, PB-783 open).

PB-1039's subject is what the port does as coded in the sub-sighting memory ladder, and the one
door the exe has that the port does not: a sub-target collapse. The port's tickSightMemory
(view.mjs:317) seeds a spotted boat's 0xC46&7 counter to 6 (submarine) / 1 (everything else) at
:338 and ages it +1 &7 at :347, on TWO calls per port round (tick.mjs:186 the pass site,
tick.mjs:360 the round site). A re-sighting RE-SEEDS rather than increments (:316), and that
re-seed is gated only by the PB-593 sub door (:296-297) and the observer's sight radius
(rules.mjs:609-611) - never by a close-range threshold. The original collapses a LIVE-counter sub:
a surface observer re-spots it only inside d^2 <= 2; three cells away it is not re-stamped and ages
out (PB-782 §3, report gate 194c:0284). So the port holds a live-counter sub at d^2 > 2 where the
exe would let it collapse. PB-783 owns putting the class-aware collapse back, gated on a DOSBox
read of 0xD16 and of the six-step collapse - the original's behaviour is NOT confirmed from the
exe, and this battery's pin labels every arm "remake characterization; PB-783 open, not confirmed
from the exe" (the card's dictated label).

AC1 coverage, measured (probe-levers-v2.stdout, broad family, clean signal logic - 24
baseline-green sub/sight pins, 3 baseline-crash artifacts excluded): the card's arms (a) (a sub
spotted once at range then out of sight) and (c) (a control sub never spotted stays hidden) are
COVERED and are NOT re-graded here. Arm (a): L-1 sub-seed and L-2 age-two-steps red
pb734+pb875, L-3 cadence-round-off reds pb734+pb761+pb777. Arm (c): L-4 sub-door-off reds
pb283+pb408+pb413+pb446+pb593+pb762+pb875+sight. The dark seam is arm (b)'s collapse: L-5 (the exe
d^2<=2 re-spot rule ADDED to liveSight) reds NOTHING across the whole family - it is the seam this
battery's pin adds, and probe-l5-verify.stdout proves L-5 FIRES (the d^2=9 re-spot counter goes
7 -> 0 under it, so the darkness is real, not a no-op mutant).

Arm (the pin collects failures, so the red set is exact):
  B  a sub at d^2 <= 2 ages on the standard ladder as coded (B-1: seed 7, then 7 -> 0 out of
     sight - census, the ladder itself is pb734's and is cited not re-graded), AND the re-spot is
     NOT collapsed (B-2: a live-counter sub at d^2 = 9, held in continuous contact, is re-seeded
     and holds counter 7 where the exe would age it out). This is the card's arm (b) "a sub at
     d2<=2: the aging as coded" plus the card title's close-range collapse. The arm token "B"
     preserves the card's (b) mapping; the card's arms (a) and (c) are covered (above) and are
     deliberately not re-graded, per the card's "uncovered arms only".

One mutant, the dark seam, and the EXACT arm set it must red through BOTH legs (standalone
_only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set equality: rc != 0 AND the
leg's red arms are exactly the declared set, matched by the arm's own prefix in the joined
failure message, not a token found anywhere in the output.

  M-1 collapse-respot            the exe's d^2<=2 re-spot collapse is added to liveSight's
                                 observer loop (view.mjs:305): a submarine carrying a live
                                 counter is no longer re-spotted from beyond d^2 <= 2. Arm B's
                                 B-2 d^2=9 re-spot ("holds 7") goes red - the counter ages to 0 -
                                 and the "the port collapsed it" characterization assertion goes
                                 red with it: B red. B-1's close-range aging is untouched (the
                                 first sighting seeds at counter 0, where the collapse is inert,
                                 and the out-of-sight age is a radius miss the collapse never
                                 reaches), and the d^2=1 re-spot contrast is inside d^2 <= 2 where
                                 the collapse does not fire: the red set is exactly {B}.

The coupling, honestly: there is one arm and one mutant, so the bijection is strict - M-1 reds
{B} and nothing else, and no two arms share a door (there is only one arm). Arm B's B-1 close-range
aging is census, not assertion-for-red, for the same reason pb1038 carried arm C's post-buy timer
as census: the only levers that move the seed/age ladder (L-1 sub-seed, L-2 age-two-steps) are
pb734's and pb875's doors, cited not re-graded, so a second mutant here would either duplicate
their batteries or break the one-mutant-per-arm bijection the card asks for. Every arm goes red
under exactly one mutant (B <- M-1) and the ladder is held by the cited pins.

Every anchor occurs exactly once at base 3368367 (verified before writing this row):
  web/server/view.mjs   if (!withinSight(own, unit)) return false;

Darkness (AC1): the census /mnt/nas/host-ops/openchq/pb1039/probe-fixtures.json (the as-coded
measurements: a sub at d^2=1/2/4 ages identically to d^2=25; a live-counter sub at d^2=9 holds 7
on re-spot; a still sub is never seeded), probe-levers-v2.stdout (the broad-family lever sweep:
L-5 dark, the arm-(a)/(c) levers caught), and probe-l5-verify.stdout (L-5 FIRES, 7 -> 0). No pin
drives a live-counter sub's re-spot at d^2 > 2 or grades that the re-spot is distance-blind - that
is the dark seam this battery's pin adds. pb734_sight_memory grades the seed+age ladder,
pb875_sub_visibility_guard the one-value sub memory on the wire, pb593/pb762/pb283/pb413/sight the
sub hiding door, pb761/pb777 the round cadence - all cited, none re-graded.

Pins:   pb1039_sub_close_range_collapse.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1039_sub_close_range_collapse_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line; neither
leg sets OPENCHQ_DATA and the real account database is never opened (run.mjs owns a throwaway
mkdtemp store per process, and with no board extract the in-suite leg takes the node-only path -
"server suite" skipped, the pin still graded through the same runNodeTests ctx the full suite
passes). The pin's facts are root-invariant by construction: it builds a 1942 board with
openMatch and SYNTHETIC pieces and reads no extract, so OPENCHQ_DATA is irrelevant and the bundled
board and the extract give the same rows (the bundled-board sites census at the fixture cells is
empty - probe-fixtures.json sitesCensus - so no dock door interferes).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1039_sub_close_range_collapse_mutants", env_prefix="PB1039")

PINS = ["pb1039_sub_close_range_collapse.mjs"]
VIEW_REL = "web/server/view.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing this row).
COLLAPSE_OLD = "    if (!withinSight(own, unit)) return false;"
COLLAPSE_NEW = (
    "    if (!withinSight(own, unit)) return false;\n"
    "    if (unit.kind === \"submarine\" && sightCounter(match, side, unit) !== 0 "
    "&& ((own.x - unit.x) ** 2 + (own.y - unit.y) ** 2) > 2) return false; "
    "// MUTANT M-1: the exe d2<=2 re-spot collapse (PB-782 s3)"
)

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-collapse-respot", VIEW_REL, COLLAPSE_OLD, COLLAPSE_NEW, ["B"]),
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
    refuse_self_mutation("pb1039_sub_close_range_collapse_mutants", PINS, MUTANTS)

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
    print("PB1039_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())