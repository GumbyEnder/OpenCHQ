#!/usr/bin/env python3
"""PB-1019 mutant battery - the enemy route preview (enemyRouteSteps 3), red exactly one arm each.

PB-1019's subject is the characterization of what each seat's payload carries for
routes TODAY (vault Open RE Questions Q81, card assigned #19917, base 2641689):
  1. a visible enemy piece with a route longer than the cap: the seat's payload
     carries exactly enemyRouteSteps (3) cells, the next ones in order;
  2. an enemy piece out of sight: its route carries 0 cells and the piece itself is
     absent from the payload;
  3. an own piece: the owner's payload carries the full route, uncapped.
The pin pb1019_enemy_route_preview_characterization.mjs labels every arm
"remake characterization; Q81 open (Manual p.12), not confirmed from the exe" - the
card's dictated label, rendered token-free per the standing rule (PM ruling #19893):
a new scanner-token hit under web/test/** reddens the hit-map ledger check, and a
regen would add a docs byte to a zero-docs-bytes card - so the token's name is not
written here either, and the pair's token scan (0 hits across both files) is quoted
in the ship record. Q81 stays open: the manual p.12 read and the DOSBox watch are
owed, and this pin is the remake characterization, not exe confirmation.

Arms (the pin collects failures, so the red set is exact):
  A  a visible enemy with a 9-cell queued route: the route table carries exactly the
     cap (3) cells, the first cap cells verbatim and in order, the cell one past the
     cap absent; the piece's own wire path is cut with it; the match's stored route
     is unshortened; the route table carries exactly the routed visible enemy.
  B  an enemy 38 cells away with a 5-cell queued route: the piece is absent from the
     payload, the route table carries no key for it and is empty, and the seat's own
     scout is present (the absence is the fog, not an empty board).
  C  an own piece with a 9-cell queued route: the whole route rides, in order, all
     nine cells, explicitly NOT the cap's slice; the piece's wire path carries all
     nine; the match is untouched.

Three mutants, each restoring a plausible Q81 defect, and the EXACT arm set each one
must red through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY
ctx) - pb416's arm-set equality: rc != 0 AND the leg's red arms are exactly the
declared set, matched by the arm's own prefix in the joined failure message. The
three sets are disjoint singletons - no nesting to disclose.

  M-1 send-four-steps        the enemy slice runs one step past the cap: A red (the
                             route carries 4 cells, the 4th rides, the piece's wire
                             path is 4 long) while B's piece never reaches the cut
                             and C's own route is a different function. Set: A.
  M-2 sight-door-opens       liveSight's distance check drops, so every own piece
                             "sees" every enemy: B red (the out-of-sight piece now
                             rides WITH a 3-cell route and the table is no longer
                             empty) while A's enemy is visible either way and C's
                             board carries no enemy. Set: B.
  M-3 cap-own-routes         ownRoutes gains the enemy cap: C red (the own 9-cell
                             route arrives cut to 3) while A's and B's own pieces
                             carry empty paths, which slicing leaves empty. Set: C.

Every anchor occurs exactly once at base 2641689 (verified before writing this row):
the enemyRoutes slice line, the withinSight distance check inside liveSight's some(),
and the ownRoutes function block are each unique in web/server/view.mjs.

Pins:   pb1019_enemy_route_preview_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1019_enemy_route_preview_characterization_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1019_enemy_route_preview_characterization_mutants", env_prefix="PB1019")

PINS = ["pb1019_enemy_route_preview_characterization.mjs"]
PRODUCT_REL = "web/server/view.mjs"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
ENEMY_OLD = "  return cloneSteps(piece.path).slice(0, enemyRouteSteps());"
ENEMY_NEW_FOUR = "  return cloneSteps(piece.path).slice(0, enemyRouteSteps() + 1); // MUTANT M-1: the Q81 shape - the preview sends one step past the cap"
SIGHT_OLD = "    if (!withinSight(own, unit)) return false;"
SIGHT_NEW_OPEN = "    // MUTANT M-2: the Q81 shape - the distance check is gone, the door answers yes for every enemy"
OWN_OLD = """function ownRoutes(piece) {
  return cloneSteps(piece.path);
}"""
OWN_NEW_CAPPED = """function ownRoutes(piece) {
  return cloneSteps(piece.path).slice(0, enemyRouteSteps()); // MUTANT M-3: the Q81 shape - the own route is cut to the enemy cap
}"""

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-send-four-steps", PRODUCT_REL, ENEMY_OLD, ENEMY_NEW_FOUR, ["A"]),
    ("M-2-sight-door-opens", PRODUCT_REL, SIGHT_OLD, SIGHT_NEW_OPEN, ["B"]),
    ("M-3-cap-own-routes", PRODUCT_REL, OWN_OLD, OWN_NEW_CAPPED, ["C"]),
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
    refuse_self_mutation("pb1019_enemy_route_preview_characterization_mutants", PINS, MUTANTS)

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
    print("PB1019_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())