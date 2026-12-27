#!/usr/bin/env python3
"""PB-1022 mutant battery - the parked-aircraft terrain attrition characterization
(PB-676 C), red exactly one arm each.

PB-1022's subject is what the remake does today to the strength of an aircraft that SITS
(based or parked, not flying a mission) on each terrain class (vault Dev Tasks PB-1022,
card assigned #19960, base 2641689). The unit-level terrain exemption is already owned
in-tree by pb723_parked_aircraft.mjs (PB-723/PB-727) and pb676_attrition.mjs section 5,
and the per-piece oil bill excluding aircraft by the sibling branch pb1016; the dark seam
this battery grades is the REPAIR side - move.mjs:992 skips the air layer unconditionally
and NO repair pin mentions a plane (darkness probe R-1: nothing in the census reds).

The pin pb1022_parked_aircraft_terrain_attrition_characterization.mjs labels every arm
"remake characterization; PB-676 C open, not confirmed from the exe" - the card's dictated
label, rendered token-free per the standing rule (PM ruling #19893): the ledger scan
(tools/pb719-ledger.py:300) counts the two scanner tokens under web/test/**, and
neither token is written here or in the pin, so the counted hits do not move.

Arms (the pin collects failures, so the red set is exact):
  A  parked attrition: a plane on desert, on jungle and on polar, 5 rounds each: strength
     unmoved after every round, zero events.
  B  the control, damaged and based: the same plane at 60 - plain (rate 0: unmoved), own
     city (the site branch never reaches a plane: unmoved), 5 repair steps at that own
     city (the :992 skip: unmoved - a based plane never repairs), 5 tickAir passes
     (no inactiveUntil: announces nothing).
  C  the census verdict pinned as coded: the layer is the difference and the machinery is
     live on land - a land unit on desert drains by the config rate with the config floor,
     a damaged land unit at an own city repairs by the config rate, a land unit at an own
     city is NOT drained by the site branch (the ownership exemption, move.mjs:1072).

Three mutants, one per arm. Each edits web/server/move.mjs (the product step code the pin
grades - the darkness probe mutated the same file class) and restores it byte-for-byte;
the EXACT arm set each one must red through BOTH legs (standalone _only.mjs and the
in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set equality: rc != 0 AND the leg's red
arms are exactly the declared set, matched by the arm's own prefix in the joined failure
message. The three sets are disjoint singletons - no nesting to disclose.

  M-1 attrition-skip-off    move.mjs:1050 `if (!piece || isAircraft(piece)) continue;`
                            loses the air term: every plane drains on desert/jungle/polar.
                            A red (all three terrains); B stays green (plain rate 0, and
                            the own-city case is spared by the ownership exemption before
                            the rate ever fires); C green (land was never skipped). Set: A.
  M-2 repair-skip-off       move.mjs:992 `if (isAircraft(piece)) continue;` removed: a
                            based damaged plane repairs at its own city. B red (the dark
                            seam); A green (no repair step runs); C green (land was never
                            skipped). Set: B.
  M-3 site-list-city-out    move.mjs:1063 the isSite list loses "city": the ownership
                            exemption stops applying to city cells, so a land unit at an
                            OWN city drains by the city rate. C red (the ownership
                            exemption arm); A green (desert/jungle/polar are not sites);
                            B green (a plane is skipped before the site branch). Set: C.

All three anchors occur exactly once at base 2641689 (verified before writing this row).

Pins:   pb1022_parked_aircraft_terrain_attrition_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1022_parked_aircraft_terrain_attrition_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the file's md5 before==after printed on its own line; neither
leg sets OPENCHQ_DATA, so the pin grades on synthetic probe rooms and the real account
database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1022_parked_aircraft_terrain_attrition_characterization_mutants", env_prefix="PB1022")

PINS = ["pb1022_parked_aircraft_terrain_attrition_characterization.mjs"]
MOVE_REL = "web/server/move.mjs"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
SKIP_ATTRITION_OLD = "    if (!piece || isAircraft(piece)) continue;"
SKIP_ATTRITION_NEW = "    if (!piece) continue; // MUTANT M-1: the air term removed (PB-1022 battery)"

SKIP_REPAIR_OLD = "    if (isAircraft(piece)) continue; // a plane away on a mission is not on the ground"
SKIP_REPAIR_NEW = "    // MUTANT M-2: the air skip removed (PB-1022 battery)"

SITE_LIST_OLD = '    const isSite = ["city", "base", "dock", "docks", "oilfield", "capital"].includes(name);'
SITE_LIST_NEW = '    const isSite = ["base", "dock", "docks", "oilfield", "capital"].includes(name); // MUTANT M-3'

# (name, file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-attrition-skip-off", MOVE_REL, SKIP_ATTRITION_OLD, SKIP_ATTRITION_NEW, ["A"]),
    ("M-2-repair-skip-off", MOVE_REL, SKIP_REPAIR_OLD, SKIP_REPAIR_NEW, ["B"]),
    ("M-3-site-list-city-out", MOVE_REL, SITE_LIST_OLD, SITE_LIST_NEW, ["C"]),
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
    # PB-803: no row may edit a node it grades. Every row carries the product step file.
    refuse_self_mutation("pb1022_parked_aircraft_terrain_attrition_characterization_mutants", PINS, MUTANTS)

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
    token = re.search(r"^PB1022_PARKED_AIR_TERRAIN_OK.*$", s_out, re.M)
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
    print("PB1022_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())