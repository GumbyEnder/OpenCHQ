#!/usr/bin/env python3
"""PB-1009 mutant battery - the mandatory window must move only with the clock.

PB-1009's subject is the dark seam the AC1 census left: the fate of an armed mandatory-peace
window under cease-fire TRAFFIC. The gate itself is pinned twice over (pb245b AC2, unmerged
pb871 A1); the wartime proposal semantics are pb200's and pb871 B1/B2's; the cold-war door is
marked by pb871 B3; the clock mechanics are pb507's. No existing pin grades what the proposal
and the decline leave behind, or what spends the window. pb1009_peace_window_traffic.mjs pins
that in three arms:

  A  a proposal during an armed window leaves the window byte-identical (board, match and the
     counter's readout unmoved with it - the byte-identity covers units AND the stamp)
  B  a decline during an armed window leaves the window byte-identical to what the proposal left
  C  the clock is the spender: each running beat spends exactly rate*gap, canResume flips only
     at zero, the spent window releases the press. C runs NO traffic (the AC3 fix below).

Three mutants, each restoring a plausible defect in the seam, and the EXACT arm set each one
must red through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) -
pb416's arm-set equality: rc != 0 AND the leg's red arms are exactly the declared set, matched
by the arm's own sentence, not a token found anywhere in the output.

The AC3 fix (#19795/#19799): each mutant must red EXACTLY its named arm - the 1:1 term. C
carries no traffic, so a traffic mutant reds only its own door's arm: M-1 -> A, M-2 -> B,
M-3 -> C. The split costs no coverage: A/B's window byte-identity covers the stamp too.

  M-1 proposal-spends-window   the proposal door zeroes the window (the MEASURED deviation class
                               at the propose side - see the pin's header): A red only (the
                               window is no longer byte-identical). B stays green: its snapshot
                               is taken AFTER the proposal. C stays green: C runs no traffic.
  M-2 decline-enters-peace     the decline runs the acceptance path: B red only (the decline
                               moved the window and announced an agreement). A stays green: no
                               decline in A. C stays green: no traffic in C.
  M-3 beat-rate-display        the beat spends at the display divisor instead of the clock rate:
                               C red only (the second beat spends 63.717, not 100). A and B run
                               no beats.

The measured ACCEPT-side deviation (an acceptance during an armed window destroys the window and
opens the p.32 gate early) is reported, not pinned - a mutant that blessed it would grade the
bypass as correct. The pin's arms are written so a future peace-gate ruling on the door bounces
A/B into a rewrite rather than silently passing.

Every anchor occurs exactly once at base 3ed46f7 (verified before writing this row).

Pins:   pb1009_peace_window_traffic.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1009_peace_window_traffic_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1009_peace_window_traffic_mutants", env_prefix="PB1009")

PINS = ["pb1009_peace_window_traffic.mjs"]
LATE_REL = "web/server/late.mjs"
PEACE_REL = "web/server/peace.mjs"

# Each anchor occurs exactly once at base 3ed46f7 (verified before writing this row).
PROPOSE_OLD = '    match.ceasefire = { by: side, round, status: "pending", answeredRound: null };'
PROPOSE_NEW = ('    match.ceasefire = { by: side, round, status: "pending", answeredRound: null };\n'
               '    if (match.peace) match.peace.units = 0; // MUTANT M-1: the proposal door spends the window')
DECLINE_OLD = '  if (!accept) {'
DECLINE_NEW = '  if (false) { // MUTANT M-2: a decline runs the acceptance path'
RATE_OLD = '  const rate = peaceRules().unitsPerSecond;'
RATE_NEW = '  const rate = peaceRules().displayUnitsPerSecond; // MUTANT M-3: the beat spends at the display rate'

# (name, product file, old anchor, new text, expected red arm set - EXACTLY one arm each,
#  the 1:1 term of the AC3 fix #19795/#19799)
MUTANTS = [
    ("M-1-proposal-spends-window", LATE_REL, PROPOSE_OLD, PROPOSE_NEW, ["A"]),
    ("M-2-decline-enters-peace", LATE_REL, DECLINE_OLD, DECLINE_NEW, ["B"]),
    ("M-3-beat-rate-display", PEACE_REL, RATE_OLD, RATE_NEW, ["C"]),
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
        m = re.match(r"^([ABC]):", part.strip())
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
    refuse_self_mutation("pb1009_peace_window_traffic_mutants", PINS, MUTANTS)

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
    print("PB1009_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())