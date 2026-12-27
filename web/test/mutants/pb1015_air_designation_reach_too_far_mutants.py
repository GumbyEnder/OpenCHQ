#!/usr/bin/env python3
"""PB-1015 mutant battery - the air-designation reach ("Too far") lane and the move-order side.

PB-1015's subject is the lane pb540b/pb178 do NOT grade: the MOVE-ORDER side (no distance cap on
land/sea orders; the only long-line refusal is the terrain path-COST budget, never a distance word)
and the STRIKE-side edge with its exact refusal sentence (pb540b grades the bomb side).
pb1015_air_designation_reach_too_far.mjs characterizes the post-PB-540 tree - per-era circles
measured in `paces` (wrap-aware squared Euclidean) - labelled "remake characterization;
post-PB-540 port matches exe 0xe3e4 10/15 squared-Euclidean (FUN_188b_0216) per Q85" on every
arm (PM ruling #19867 item 1 replaces the card's original label). The card's pre-PB-540 premise (restrictedReach 6 Chebyshev)
is recorded as stale in the pin header; the product fix stays parked under the web freeze.

Arms (the pin collects failures, so the red set is exact):
  A  move orders carry no distance cap: a 120-cell land order is ACCEPTED, and the 240-cell
     line's refusal is the terrain path-COST march budget's own sentence, never a distance word
  B  a strike exactly at the 1942 restricted edge (10 cells) is ACCEPTED (paces 100, not > 100)
  C  one cell beyond the edge is refused with the code's own sentence, and the refusal costs
     the plane nothing (the gate sits before the oil and the launch)
  D  the (8,8) diagonal: chebyshev 8 would ride inside the 10-circle, the coded paces 128 does
     not - the metric discriminator, strike side, 10-circle era

Five mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 move-distance-cap          a naive Manhattan distance cap is added to planOrder: A red
                                 (the 120-cell acceptance and the cost-sentence assertion both
                                 fail on the cap's "Too far."). B/C/D fly missions through
                                 sendMission, which never calls planOrder. Set: A.
  M-2 designation-gate-disabled  the strike/bomb circle gate is switched off: C red (no refusal),
                                 D red (no refusal). B stays green (the edge is accepted with or
                                 without the gate). A runs no missions. Set: C + D.
  M-3 metric-chebyshev-squared   the gate's paces compare is swapped for a Chebyshev-squared
                                 compare: D red (the (8,8) diagonal now rides inside 10 and is
                                 accepted). B (100) and C (121) keep their verdicts under the
                                 swapped metric. A runs no missions. Set: D.
  M-4 refusal-text-drift         the refusal sentence drifts ("restricted zone" for "restricted
                                 air radius"): C red and D red on the exact-sentence assertion.
                                 B/A carry no sentence. Set: C + D.
  M-5 strict-boundary            the gate compares away >= restricted^2 instead of >: B red (the
                                 edge itself is now refused). C (121) and D (128) were already
                                 refused and keep the same sentence. A runs no missions. Set: B.

Every anchor occurs exactly once at base 2641689 (verified before writing this row).

Pins:   pb1015_air_designation_reach_too_far.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1015_air_designation_reach_too_far_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1015_air_designation_reach_too_far_mutants", env_prefix="PB1015")

PINS = ["pb1015_air_designation_reach_too_far.mjs"]
MOVE_REL = "web/server/move.mjs"
AIR_REL = "web/server/air.mjs"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
CAP_OLD = 'if (isRefused(terrainAt(x, y) ?? -1)) return { error: "Wasteland is refused." };'
CAP_NEW = ('if (Math.abs(Number(x) - Number(piece.x)) + Math.abs(Number(y) - Number(piece.y)) > 50) '
           'return { error: "Too far." }; // MUTANT M-1: a naive distance cap\n'
           + CAP_OLD)
GATE_OLD = 'if (away > restricted * restricted) {'
GATE_NEW = 'if (false) { // MUTANT M-2: the circle gate is gone'
PACES_OLD = 'const away = paces(plane, { x: wx, y: at.y });'
PACES_NEW = ('const away = Math.max(Math.min(Math.abs(Number(plane.x) - wx), CELL_W - Math.abs(Number(plane.x) - wx)), '
             'Math.abs(Number(plane.y) - at.y)) ** 2; // MUTANT M-3: chebyshev rides the corner')
TEXT_OLD = '+ " must be inside the restricted air radius (" + restricted'
TEXT_NEW = '+ " must be inside the restricted zone (" + restricted // MUTANT M-4: the refusal drifts'
STRICT_OLD = 'if (away > restricted * restricted) {'
STRICT_NEW = 'if (away >= restricted * restricted) { // MUTANT M-5: the edge is refused too'

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-move-distance-cap", MOVE_REL, CAP_OLD, CAP_NEW, ["A"]),
    ("M-2-designation-gate-disabled", AIR_REL, GATE_OLD, GATE_NEW, ["C", "D"]),
    ("M-3-metric-chebyshev-squared", AIR_REL, PACES_OLD, PACES_NEW, ["D"]),
    ("M-4-refusal-text-drift", AIR_REL, TEXT_OLD, TEXT_NEW, ["C", "D"]),
    ("M-5-strict-boundary", AIR_REL, STRICT_OLD, STRICT_NEW, ["B"]),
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
    refuse_self_mutation("pb1015_air_designation_reach_too_far_mutants", PINS, MUTANTS)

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
    print("PB1015_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())