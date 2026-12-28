#!/usr/bin/env python3
"""PB-1030 mutant battery - the 2023 opening economy r0: In 1200 / Out 450 / net +750, both seats.

PB-1030's subject is what the REMAKE does at round 0 of the 2023 era, pinned so a later DOSBox
answer shows up as a deliberate red. The pin pb1030_2023_opening_economy_r0_income_vs_bill.mjs
labels every arm "remake characterization; 2023 opening economy open, not confirmed from the exe"
(the card's dictated label, rendered token-free - the card's wording carries no ledger token).

Arms (the pin collects failures, so the red set is exact):
  A  blue r0 as coded: In 1200 / Out 450 / net +750 / reserve 10000, decomposition + board
     census, seed-invariant across the deal's seeds 1..20
  B  red r0 as coded: the same, the red seat's own read
  C  the net after one round = In-Out, settled the way a wartime round settles it: the bill the
     settlement recorded (lastOut) === the round frame's own bill; the reserve delta ===
     min(net, cap headroom) === 0 at the cap; no dry/refuel events. C grades the CROSS-PATH
     identity, not fixed numbers, so a seat-specific frame change cannot ride it.

Three mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 blue-flag-leak              regionFlagsByEra["2023"] blue side goes 0 -> 1: the opening
                                  frame bills 20 x OWN flags, so blue r0 Out becomes 470 and the
                                  net 730. A red (flagOut/out/net). B stays green (red owns no
                                  flags at r0) and C stays green (the r1 identities hold on
                                  either side's numbers: lastOut === Out, delta === min(net, 0)).
                                  Set: A.
  M-2 red-flag-leak               the red side goes 0 -> 1: red r0 Out 470 / net 730. B red.
                                  A stays green. C stays green (same identities). Set: B.
  M-3 settlement-bill-unrecorded  settleOil's meter.lastOut write is zeroed: the settlement
                                  still pays the bill (held stays at the cap, no shortage), but
                                  it no longer records what it paid. A/B stay green (neither
                                  ticks nor reads lastOut). C red (lastOut 0 !== Out 450).
                                  Set: C.

Why the flag rows are the only seat-specific r0 levers: 2023's regionFlagsByEra is [0, 0], so no
code-only flag mutation is observable at r0 (0 x 20 = 0 either way) - the config value itself is
the anchor, and config/game.json is mutated at runtime and restored byte-for-byte (pb1020/pb1021/
pb442/pb468 precedent). The 2023 opening's other terms (In 1200, cityOut 450, base 200, reserve
10000) are era-wide, so any code-only mutation of them reddens BOTH A and B - not 1:1.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  config/game.json  "2023": [0, 0]                                   (regionFlagsByEra)
  web/server/resources.mjs  meter.lastOut = Number(flow.out || 0);   (settleOil's write)

Pins:   pb1030_2023_opening_economy_r0_income_vs_bill.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1030_2023_opening_economy_r0_income_vs_bill_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1030_2023_opening_economy_r0_income_vs_bill_mutants", env_prefix="PB1030")

PINS = ["pb1030_2023_opening_economy_r0_income_vs_bill.mjs"]
CONFIG_REL = "config/game.json"
RESOURCES_REL = "web/server/resources.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
FLAGS_OLD = '"2023": [0, 0]'
FLAGS_NEW_BLUE = '"2023": [1, 0]'
FLAGS_NEW_RED = '"2023": [0, 1]'
LASTOUT_OLD = "meter.lastOut = Number(flow.out || 0);"
LASTOUT_NEW = "meter.lastOut = 0; // MUTANT M-3: the settlement does not record the bill it paid"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-blue-flag-leak", CONFIG_REL, FLAGS_OLD, FLAGS_NEW_BLUE, ["A"]),
    ("M-2-red-flag-leak", CONFIG_REL, FLAGS_OLD, FLAGS_NEW_RED, ["B"]),
    ("M-3-settlement-bill-unrecorded", RESOURCES_REL, LASTOUT_OLD, LASTOUT_NEW, ["C"]),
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
    refuse_self_mutation("pb1030_2023_opening_economy_r0_income_vs_bill_mutants", PINS, MUTANTS)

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
    print("PB1030_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())