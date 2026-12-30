#!/usr/bin/env python3
"""PB-480 mutant battery - a lake cell is plain ground, and the ocean stays a transport.

web/test/nodes/pb480_lake_pace.mjs grades three arms:
  (a) class-3 lake at (78,41) is 1 beat, and a tank crosses three plain-pace cells in 2 rounds;
  (b) the lake never makes a tank cargo, even when it stops on it;
  (c) the ocean transport legs are unchanged (pace 2, land piece becomes a transport).

Five mutants, each on its own door into the regression:
  M-1 lake-back-in-transport   config.crawlPace.transport = ["ocean","lake"]   -> (a) red
  M-2 lake-beat-row            config.crawlPace.beats.lake = 2                 -> (a) red
  M-3 lake-stamped-cargo       move.mjs stamps terrain 3 as water too          -> (b) red (parked half)
  M-4 ocean-transport-dropped  config.crawlPace.transport = []                 -> (c) red
  M-5 stamp-only-crossed-half  move.mjs stamps a spent-path dry arrival cargo  -> (b) red (crossed half)

"red as required" means rc != 0 AND the output carries the arm's own label. The clean tree is
graded first on BOTH node legs (standalone run-one-node.mjs and in-suite OPENCHQ_NODES_ONLY
run.mjs); each mutant is restored byte-for-byte with the product file's md5 before==after on its
own row line, and the tree is graded dirty 0 before and after.

PB-1057: M-3's declared arm is (b), and the pin now delivers that label - pb480's parked-tank
flag check runs ahead of the crossing block, because ctx.fail throws on the first failure and M-3
also changes the crossing's round count (arm (a) reddened first at base; measured, #20176).

PB-1061: M-5 is the stamp-only mutant for arm (b)'s CROSSED half - the half no base mutant
reaches, because M-3 reddens the parked half first. The (b) label is shared by both halves, so
M-5's declared arm is the crossed-half sentence VERBATIM: the battery's own `arm in out` check
then proves which half reddened. The stamp keys on a spent path (syncTransport runs after
piece.path.shift()), so it lands after every pass-top kind-code read: the crossing's round count
(arm (a)) and the parked tank's path cannot move. Measured: the M-5 row's output carries the
crossed sentence and not the parked one, and no rounds sentence.

PB-1065: M-5's crossed-half arm string is pinned to the leg by a sweep-only anchor
(ANCHOR_CASES): rewording either the battery constant CROSSED_HALF_ARM or the leg's
fail() string at pb480_lake_pace.mjs:111 takes the anchor sweep STALE>0. No mutant
semantics change; main() never executes ANCHOR_CASES.

Usage:  python3 web/test/mutants/pb480_lake_pace_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb480_lake_pace_mutants", env_prefix="PB480")

NODE = "pb480_lake_pace.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
MOVE = "web/server/move.mjs"

TRANSPORT_ONE = '"transport": [\n        "ocean"\n      ],'

# PB-1065: arm (b)'s crossed-half sentence VERBATIM, in ONE place. M-5's declared arm
# and the sweep anchor below read this constant, so the battery's `arm in out` check
# and the anchor can never drift from each other - and rewording either the constant
# or the leg's fail() at pb480_lake_pace.mjs:111 takes the anchor STALE.
CROSSED_HALF_ARM = "pb480: (b) a tank that crossed the lake is carrying the transport flag"

MUTANTS = [
    (
        "M-1-lake-back-in-transport", CONFIG,
        TRANSPORT_ONE,
        '"transport": [\n        "ocean",\n        "lake"\n      ],',  # MUTANT M-1
        "pb480: (a)",
    ),
    (
        "M-2-lake-beat-row", CONFIG,
        '"beats": {\n        "forest": 1,',
        '"beats": {\n        "lake": 2,\n        "forest": 1,',  # MUTANT M-2
        "pb480: (a)",
    ),
    (
        "M-3-lake-stamped-cargo", MOVE,
        "  const inWater = isWater(x, y);\n  const cargo = inWater && piece.domain !== \"sea\";",
        "  const inWater = isWater(x, y) || Number(terrainAt(x, y)) === 3;  // MUTANT M-3\n  const cargo = inWater && piece.domain !== \"sea\";",
        "pb480: (b)",
    ),
    (
        "M-4-ocean-transport-dropped", CONFIG,
        TRANSPORT_ONE,
        '"transport": [],',  # MUTANT M-4
        "pb480: (c)",
    ),
    (
        "M-5-stamp-only-crossed-half", MOVE,
        "  const had = piece.transport === true;\n  piece.transport = cargo;\n"
        "  return had !== cargo;",
        "  const had = piece.transport === true;\n"
        "  // MUTANT M-5 (stamp-only): a land piece whose path is SPENT - this was its last\n"
        "  // step - and that arrives on dry, non-lake ground carries the transport stamp. The\n"
        "  // stamp lands after every pass-top kind-code read, so the crossing's round count\n"
        "  // cannot move, and the parked tank arrives ON the lake, so neither its path nor its\n"
        "  // flag can move. In pb480 the only piece that arrives dry after a lake walk is the\n"
        "  // crossing tank: the red is arm (b)'s crossed half.\n"
        "  const arrivedDry = !inWater && Number(terrainAt(x, y)) !== 3 &&\n"
        "    piece.domain !== \"sea\" && piece.path.length === 0;\n"
        "  piece.transport = cargo || arrivedDry;\n"
        "  return had !== piece.transport;",  # MUTANT M-5
        # The (b) label is shared with M-3's parked half, so M-5's arm is the crossed-half
        # sentence verbatim - the battery's `arm in out` check proves WHICH half reddened.
        # PB-1065: the verbatim sentence now lives in CROSSED_HALF_ARM above - one
        # literal, two readers (this tuple and the sweep anchor).
        CROSSED_HALF_ARM,
    ),
]

# PB-1065 AC2: one sweep anchor binding M-5's expected-arm string to the pin line. The
# anchor sweep (pb883_anchor_sweep_pb887.py) imports this module and reads every
# MUT*/CASES*/ROWS*/FLIPS* list; this entry's rel is the LEG file (the real repo path,
# not the NODE base name) and its old is CROSSED_HALF_ARM, so the anchor is STALE
# exactly when the sentence no longer sits in pb480_lake_pace.mjs - which is what
# happens when either side is reworded: this constant moves, or the leg's fail() at
# :111 moves. main() never executes ANCHOR_CASES; it is sweep-only, tests-only.
ANCHOR_CASES = [
    ("M-5-crossed-half-pinned-at-leg", "web/test/nodes/pb480_lake_pace.mjs", CROSSED_HALF_ARM),
]


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA and OPENCHQ_NODES_ONLY are cleared so a leg
    cannot inherit the caller's extract or node filter (pb1056's run_leg pattern); the caller
    sets OPENCHQ_NODES_ONLY for an in-suite leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_node():
    return run_leg(["node", RUNNER, str(WT), NODE], {}, timeout=300)


def run_node_in_suite():
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": NODE})


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    rows = []
    logs = []

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)

    # PB-1057: the control is graded on BOTH node legs before any mutant runs - standalone
    # (run-one-node.mjs) and in-suite (OPENCHQ_NODES_ONLY run.mjs). A control that is red on
    # either leg makes every mutant row meaningless.
    rc_s, out_s = run_node()
    rc_i, out_i = run_node_in_suite()
    both_green = rc_s == 0 and rc_i == 0
    rows.append((NODE + "-clean",
                 "PASS" if both_green else
                 "FAIL(GREEN REQUIRED: standalone rc=%d, in-suite rc=%d)" % (rc_s, rc_i),
                 rc_s))
    if not both_green:
        print("the clean tree is not green on both legs for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean standalone (rc=" + str(rc_s) + ")\n" + out_s)
    logs.append("===== " + NODE + " clean in-suite (rc=" + str(rc_i) + ")\n" + out_i)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        restored = target.read_bytes() == original
        after_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before_md5, mutated_md5, after_md5, restored)
        reasons = []
        if rc == 0:
            reasons.append("green")
        elif arm not in out:
            reasons.append("red without the arm: " + arm)
        if not restored or before_md5 != after_md5:
            reasons.append("the file was not restored")
        if dirty_set() != baseline:
            reasons.append("the tree was dirty before or after")
        verdict = ("PASS(red %s)" % arm) if not reasons else ("FAIL(" + "; ".join(reasons) + ")")
        rows.append((name + " -> node", verdict + " | " + md5_line, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out + "\n" + md5_line)

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict.split(" | ")[0], rc))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    ok = not bad and after_dirty == baseline
    print("\nPB480_MUTANTS " + ("OK" if ok else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
