#!/usr/bin/env python3
"""PB-1014 mutant battery - cease-fire traffic during an armed mandatory-peace window.

PB-1014's subject is the accept-side consequence pb1009 REPORTED but deliberately did not pin:
proposing AND accepting a cease-fire during a live mandatory window destroys the remaining
window (enterPeace writes units: 0) and resumeWar then succeeds before the mandatory time has
elapsed - the p.32 gate opens early on two legal presses. pb1014_ceasefire_during_mandatory_peace.mjs
characterizes that measured behaviour, labelled "remake characterization; deviates from Manual
p.32 if (d) succeeds" on every arm. The product fix stays parked under the web freeze.

Arms (the pin collects failures, so the red set is exact):
  A  control: during mandatory peace with NO traffic, resumeWar is refused with the counter's
     own sentence and the remaining pair; a refused press changes nothing
  B  the propose result during peace: legal, announces itself, leaves the window byte-identical
  C  the accept result and the window afterwards: enterPeace's units: 0 pair, canResume flips,
     the coldWar flag is gone (enterPeace REPLACES the peace object)
  D  resumeWar after the accept: SUCCEEDS at once - the labelled p.32 deviation
  E  1942 has no cease-fire tool: era gate refuses the hand-made POST, the bar never shows it

Five mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 proposal-peace-gated    a peace gate is added to the PROPOSAL door: B red (refused), and
                              C/D red on their precondition proposal. A/E stay green (A runs no
                              traffic; E is refused by the era gate above the ceasefire branch).
                              Set: B + C + D.
  M-2 accept-rearms-window    enterPeace re-arms from the era seed instead of units: 0: C red
                              (the window survives the traffic, canResume stays false), D red
                              (the press is now refused). A/B/E run no acceptance. Set: C + D.
  M-3 era-gate-open           eraHas returns true for every tool in every era: E red (1942 now
                              proposes and the bar lists the tool). A-D are 1986, which already
                              has the tool. Set: E.
  M-4 resume-ignores-window   resumeWar skips the elapsed check: A red (the control press now
                              succeeds). B/C/D/E never press on a live window except D, which
                              presses on a zeroed one and still succeeds. Set: A.
  M-5 answer-side-inverted    answerCeasefire refuses the answering side instead of the
                              proposer: C red (acceptance refused), D red (precondition). A/B/E
                              green. Set: C + D.

Every anchor occurs exactly once at base 2641689 (verified before writing this row).

Pins:   pb1014_ceasefire_during_mandatory_peace.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1014_ceasefire_during_mandatory_peace_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1014_ceasefire_during_mandatory_peace_mutants", env_prefix="PB1014")

PINS = ["pb1014_ceasefire_during_mandatory_peace.mjs"]
LATE_REL = "web/server/late.mjs"
PEACE_REL = "web/server/peace.mjs"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
PROPOSE_OLD = '    match.ceasefire = { by: side, round, status: "pending", answeredRound: null };'
PROPOSE_NEW = ('    if (match.peace && match.peace.active === true) return { error: "The war is at peace." }; // MUTANT M-1\n'
               + PROPOSE_OLD)
REARM_OLD = '    units: 0,'
REARM_NEW = '    units: mandatoryUnitsForEra(match.era), // MUTANT M-2: the traffic re-arms the window'
ERA_OLD = '  return LATE_ERAS.has(String(era));'
ERA_NEW = '  return true; // MUTANT M-3: every era has every tool'
RESUME_OLD = '  if (left > 0) {'
RESUME_NEW = '  if (false) { // MUTANT M-4: the elapsed check is gone'
ANSWER_OLD = '  if (read.yours) return { error: "You proposed it; your opponent answers it." };'
ANSWER_NEW = '  if (!read.yours) return { error: "You proposed it; your opponent answers it." }; // MUTANT M-5'

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-proposal-peace-gated", LATE_REL, PROPOSE_OLD, PROPOSE_NEW, ["B", "C", "D"]),
    ("M-2-accept-rearms-window", PEACE_REL, REARM_OLD, REARM_NEW, ["C", "D"]),
    ("M-3-era-gate-open", LATE_REL, ERA_OLD, ERA_NEW, ["E"]),
    ("M-4-resume-ignores-window", PEACE_REL, RESUME_OLD, RESUME_NEW, ["A"]),
    ("M-5-answer-side-inverted", LATE_REL, ANSWER_OLD, ANSWER_NEW, ["C", "D"]),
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
    refuse_self_mutation("pb1014_ceasefire_during_mandatory_peace_mutants", PINS, MUTANTS)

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
    print("PB1014_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())