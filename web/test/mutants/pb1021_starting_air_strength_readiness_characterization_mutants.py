#!/usr/bin/env python3
"""PB-1021 mutant battery - the starting-aircraft round-0 strength/readiness
characterization (Q87.2/Q87.3), red exactly one arm each.

PB-1021's subject is the characterization of what the remake loads at round 0 for
starting aircraft in 1942 and 1986 (vault Open RE Questions Q87.2 + Q87.3, card
assigned #19954, base 2641689). The counts and the berths are already owned in-tree by
pb792_starting_air.mjs arms (a) and (d), and the 1942 opens-damaged strength check by
opening_dispositions.mjs:132 - the dark rungs this pin adds (darkness probe at base,
probes P-1/P-2/P-3a/P-3b over the 11-file census; results on file at
/mnt/nas/host-ops/openchq/pb1021/darkness-probe.stdout) are:
  1. a 1986 starting plane opening below the config maximum is caught by NOTHING in
     the tree (probe P-3b: the whole census stays green);
  2. no pin ties a STARTING plane's strength to combat.maxStrength itself -
     opening_dispositions ties it to the piece's own maxStrength field.
The pin pb1021_starting_air_strength_readiness_characterization.mjs labels every arm
"remake characterization; Q87.2/Q87.3 open item (not a live dump)" - the card's dictated
label, rendered token-free per the standing rule (PM ruling #19893): a new scanner-token
hit under web/test/** reddens the hit-map ledger check, and a regen would add a docs
byte to a zero-docs-bytes card - so the token's name is not written here either, and the
pair's token scan (0 hits across both files) is quoted in the ship record. Q87 stays
open: the DOSBox watch on the 30 air slots at 0x1364 is owed, and this pin is the remake
characterization, not a live dump.

Arms (the pin collects failures, so the red set is exact):
  A  1942: every starting plane (a fresh match's aircraft ARE the starting planes -
     round 0, nothing bought) is ready at round 0 and at the config's maximum strength,
     and its maxStrength field is that same config value (combat.maxStrength,
     config/game.json).
  B  1986: the same, on the 1986 opening.

Two mutants, one per arm, each restoring the shape a DOSBox answer would take - the
layout's air record GAINING a strength value - in web/data/dispositions.json (the data
the pin reads; the product never moves on these legs), and the EXACT arm set each one
must red through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY
ctx) - pb416's arm-set equality: rc != 0 AND the leg's red arms are exactly the declared
set, matched by the arm's own prefix in the joined failure message. The two sets are
disjoint singletons - no nesting to disclose.

  M-1 open-1942-below-max    the first 1942 blue aircraft row (cell 149,30) gains
                             "strength": 50: A red (the plane opens below the config's
                             combat.maxStrength) while B's 1986 rows are untouched.
                             Set: A.
  M-2 open-1986-below-max    the first 1986 blue aircraft row (cell 155,32) gains
                             "strength": 50: B red while A's 1942 rows are untouched.
                             Set: B. This is the dark rung the pin exists for: no
                             in-tree pin reds on it (probe P-3b); in the FULL suite the
                             1942 rung IS corroborated by opening_dispositions.mjs:132
                             (probe P-3a), which is why M-1 is not the only data path.

Both anchors occur exactly once at base 2641689 (verified before writing this row): the
1942 and 1986 first-aircraft-row blocks are unique in web/data/dispositions.json.

Pins:   pb1021_starting_air_strength_readiness_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1021_starting_air_strength_readiness_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the data file's md5 before==after printed on its own line;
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

WT, LOG = battery("pb1021_starting_air_strength_readiness_characterization_mutants", env_prefix="PB1021")

PINS = ["pb1021_starting_air_strength_readiness_characterization.mjs"]
DATA_REL = "web/data/dispositions.json"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
ROW_1942 = ('   {\n    "kind": "aircraft",\n    "domain": "land",\n'
            '    "x": 149,\n    "y": 30\n   },')
ROW_1942_STR = ('   {\n    "kind": "aircraft",\n    "domain": "land",\n'
                '    "x": 149,\n    "y": 30,\n    "strength": 50\n   },')
ROW_1986 = ('   {\n    "kind": "aircraft",\n    "domain": "land",\n'
            '    "x": 155,\n    "y": 32\n   },')
ROW_1986_STR = ('   {\n    "kind": "aircraft",\n    "domain": "land",\n'
                '    "x": 155,\n    "y": 32,\n    "strength": 50\n   },')

# (name, data file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-open-1942-below-max", DATA_REL, ROW_1942, ROW_1942_STR, ["A"]),
    ("M-2-open-1986-below-max", DATA_REL, ROW_1986, ROW_1986_STR, ["B"]),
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
    # PB-803: no row may edit a node it grades. Every row carries the DATA file.
    refuse_self_mutation("pb1021_starting_air_strength_readiness_characterization_mutants", PINS, MUTANTS)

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
    token = re.search(r"^PB1021_STARTING_AIR_ROUND0_OK.*$", s_out, re.M)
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
    print("PB1021_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())