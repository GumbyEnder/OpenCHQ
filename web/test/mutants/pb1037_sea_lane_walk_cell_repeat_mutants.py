#!/usr/bin/env python3
"""PB-1037 mutant battery - the sea-lane walk's cell repeats ("lane spurs").

PB-1037's subject is the REPEATS the 1942 opening's four spur crossing plans carry as coded at
base 3368367 - the lane graph's own detours, which lanes.mjs push (:562-570) leaves in place
because it drops only an exact repeat of the cell just pushed (a global "already seen" set
"cut loops", the comment's word) - pinned so a later DOSBox answer (PB-674 / R-33 lane) shows
up as a deliberate red. The pin pb1037_sea_lane_walk_cell_repeat.mjs labels every arm
"remake characterization; PB-674 open, not confirmed from the exe" (the card's dictated label).

Arms (the pin collects failures, so the red set is exact):
  A  the four named spur plans (blue:open:infantry:20 via 148,32; red:open:infantry:3 and
     :10 via 266,45; red:open:infantry:12 via 258,45) each pass the cell the PM named them
     by, and each repeats EXACTLY the census repeat list, every cell x2 (card arm (a)).
  B  the same four plans' step counts as coded: crossing true, path length (82/19/23/12),
     sea steps (80/17/22/6) (card arm (b)).
  C  the two control crossings that pass the same named cells repeat NOTHING, with exact
     path length and sea steps: blue:open:infantry:0 (267,39 -> 267,48, via 266,45) and
     red:open:infantry:8 (158,27 -> 148,27, via 148,32) (card arm (c)).

Three mutants, each restoring a plausible defect, and the EXACT arm set each one must red
through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's
arm-set equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the
arm's own prefix in the joined failure message, not a token found anywhere in the output.

  M-1 spur-flatten              the porter "tidies" the walk with the global already-seen set
                                the code comment says was tried and rejected (lanes.mjs push):
                                every non-adjacent repeat vanishes. Arm A's repeat lists go
                                empty and arm B's lengths/sea steps shrink with them: A + B
                                red. Arm C's controls repeat nothing, so the dedupe is a no-op
                                on them: C stays green - the control proves the sweep is not
                                vacuous. Set: A, B.
  M-2 junction-double           the adjacent-dedupe guard in push is removed, so every leg
                                junction doubles: the spur lists change, every length grows by
                                the junction count, AND the controls gain repeats too. Set:
                                A, B, C - this is the mutant that proves arm C's zero-repeat
                                assertion is load-bearing.
  M-3 splice-offbyone           the far-shore splice in planLandPath (move.mjs) is off by one
                                (`cells.slice(last + 2)`): the first far-shore land cell is
                                dropped from every crossing. The dropped cell is unique land,
                                so no repeat list moves (A stays green), but every length drops
                                by one (B red) and the controls' lengths drop too (C red).
                                Set: B, C - a second product file's door, and the proof that
                                arm A's lists are not merely the lengths in disguise.

The coupling, honestly: arms (a) and (b) grade ONE walk fact - the path - so no single-lever
mutant moves the repeat list without the counts, and no lever moves a control alone without
moving both spur arms. Measured across six levers at base (global dedupe {A,B}, adjacent-dedupe
removal {A,B,C}, SHORT_HOP_CELLS 3->60 {A,B,C}, wet-waypoint filter off {A,B}, trim off {A,B},
splice off-by-one {B,C}; /mnt/nas/host-ops/openchq/pb1037/mutant-experiment.stdout). The three
mutants shipped here are the three with DISTINCT exact sets and they cover every arm; a strict
one-mutant-per-arm bijection would require a different arm set, which the card's arms (a)/(b)/
(c) do not admit. The ship record carries this in the honest list.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/lanes.mjs    the push block (const steps = []; ... steps.push({ x: cell.x, y: cell.y }); };)
  web/server/move.mjs         ...cells.slice(last + 1).map(landStep),

Darkness (AC1): the census /mnt/nas/host-ops/openchq/pb1037/census.stdout (128 plans, 34
crossings, 4 spurs, the three named cells locating all four; pb674 section-C shape) and the
experiment above. pb674_sea_trim.mjs grades the trim and one route's waypoint report; no pin
grades the four spur plans' repeat lists, their step counts, or a control crossing - those are
the dark arms this pin adds.

Pins:   pb1037_sea_lane_walk_cell_repeat.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1037_sea_lane_walk_cell_repeat_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA and the real account database is never opened (run.mjs owns a
throwaway mkdtemp store per process). The pin's facts are root-invariant - planOrder gives the
same six plans on the bundled board as on the extract (measured both ways: census.stdout with
the root, the experiment and this battery's M0 without) - so the legs grade without it.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1037_sea_lane_walk_cell_repeat_mutants", env_prefix="PB1037")

PINS = ["pb1037_sea_lane_walk_cell_repeat.mjs"]
LANES_REL = "web/server/lanes.mjs"
MOVE_REL = "web/server/move.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
PUSH_OLD = """  const steps = [];
  const push = (cell) => {
    const prev = steps[steps.length - 1];
    if (prev && prev.x === cell.x && prev.y === cell.y) return;
    steps.push({ x: cell.x, y: cell.y });
  };"""
PUSH_FLATTEN = """  const steps = [];
  const seen = new Set(); // MUTANT M-1: the global already-seen set the comment rejects
  const push = (cell) => {
    const prev = steps[steps.length - 1];
    if (prev && prev.x === cell.x && prev.y === cell.y) return;
    if (seen.has(cell.x + "," + cell.y)) return;
    seen.add(cell.x + "," + cell.y);
    steps.push({ x: cell.x, y: cell.y });
  };"""
PUSH_NOADJ = """  const steps = [];
  const push = (cell) => { // MUTANT M-2: the adjacent-dedupe guard removed
    steps.push({ x: cell.x, y: cell.y });
  };"""
SPLICE_OLD = "      ...cells.slice(last + 1).map(landStep),"
SPLICE_OFFBYONE = "      ...cells.slice(last + 2).map(landStep), // MUTANT M-3: off-by-one far-shore splice"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-spur-flatten", LANES_REL, PUSH_OLD, PUSH_FLATTEN, ["A", "B"]),
    ("M-2-junction-double", LANES_REL, PUSH_OLD, PUSH_NOADJ, ["A", "B", "C"]),
    ("M-3-splice-offbyone", MOVE_REL, SPLICE_OLD, SPLICE_OFFBYONE, ["B", "C"]),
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
    refuse_self_mutation("pb1037_sea_lane_walk_cell_repeat_mutants", PINS, MUTANTS)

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
    print("PB1037_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())