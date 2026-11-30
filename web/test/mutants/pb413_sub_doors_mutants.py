#!/usr/bin/env python3
"""PB-413 mutant battery - break one submarine door at a time; the card fixture must name that door.

PB-413's subject is the red-submarine visibility rule as ONE card-level fixture over the same boat:
web/test/nodes/pb413_sub_doors.mjs. Each door is a branch in web/server/view.mjs seenReason(), and
each mutant below removes exactly one branch. The arms each mutant must red, as measured on this
node:

  M-1 underwater-half-off       the "not moved this round and not fighting" test is dropped
                                -> (a) red: a still submarine leaks into the enemy's view.
  M-2 air-reveals-submarines    the aircraft's submarine exclusion is dropped
                                -> (b) red: air becomes a producer for a sub, which p.18 L329 forbids
                                   ("always hidden from air and satellite scanning"). (b)'s control
                                   (the hull beside the boat, shown by the same live aircraft) stays
                                   green, so the red is the sub rule and not a dead ring.
  M-3 intel-door-shut           the running bar's `true` answer is turned into `null`
                                -> (c) red: the bar covers the boat's column and the boat is not on
                                   the wire. The bar-local control (a time before the bar reaches
                                   the column) stays green, because that arm never asked the bar.
  M-4 satellite-word-lost       the revealedBy mapping always answers "intel"
                                -> (d) red: a satellite stamp reads intel. (c) stays green - a live
                                   pass is answered by scanGate before that mapping is reached.

A node pin throws at the FIRST failing arm, so each mutant reds one sentence and the verdict is
that sentence, not a token found somewhere in the output: "red as required" means rc != 0 AND the
single `Error: pb413: <sentence>` line is the declared sentence for that mutant. A third arm red or
a missing one fails the row.

Usage:  python3 web/test/mutants/pb413_sub_doors_mutants.py [--worktree <path>] [--log <path>]
Both `--x v` and `--x=v` are accepted; a bad invocation exits 64 instead of planting nothing and
returning 0 (the PB-412 trap). The tree's dirty set is snapshotted before the first plant and must be
identical after every restore. Each mutant file is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

USAGE = ("usage: pb413_sub_doors_mutants.py [--worktree <path>] [--log <path>] "
         "[repo-root]  (both --x v and --x=v are accepted)")

NODE = "pb413_sub_doors.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-underwater-half-off", "web/server/view.mjs",
        '  const subHidden = unit.kind === "submarine" && !movedThisRound(unit, match) && !unit.fighting;',
        '  const subHidden = false;  // MUTANT M-1: the underwater half is off',
        "(a) a stationary red submarine inside blue's cruiser ring leaked into blue's view",
    ),
    (
        "M-2-air-reveals-submarines", "web/server/view.mjs",
        '        if (unit.kind === "submarine") return false;',
        '        // MUTANT M-2: air is allowed to reveal a submarine',
        "(b) a moving red submarine under blue's aircraft alone was revealed by air",
    ),
    (
        "M-3-intel-door-shut", "web/server/view.mjs",
        '  if (gated === true) return "intel";',
        '  if (gated === true) return null;  // MUTANT M-3: the bar covers it and nothing is sent',
        "(c) a running intel pass covering the boat's column did not put it on the wire",
    ),
    (
        "M-4-satellite-word-lost", "web/server/view.mjs",
        '    return unit.revealedBy === "satellite" ? "satellite" : "intel";',
        '    return "intel";  // MUTANT M-4: every stamp reads intel',
        '(d) the satellite stamp read "intel", not satellite',
    ),
]


def parse_argv(argv):
    opts = {"worktree": None, "log": os.environ.get("PB413_LOG", "")}
    rest = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        key = None
        for name in ("worktree", "log"):
            if arg == "--" + name:
                if i + 1 >= len(argv):
                    print("--%s needs a value\n%s" % (name, USAGE))
                    return None
                opts[name] = argv[i + 1]
                i += 2
                key = name
                break
            if arg.startswith("--" + name + "="):
                opts[name] = arg.split("=", 1)[1]
                i += 1
                key = name
                break
        if key:
            continue
        if arg.startswith("--"):
            print("unknown option %s\n%s" % (arg, USAGE))
            return None
        rest.append(arg)
        i += 1
    if opts["worktree"] is None:
        opts["worktree"] = rest[0] if rest else os.environ.get("PB413_WT", ".")
    return opts


def run_node(wt):
    proc = subprocess.run(["node", RUNNER, str(wt), NODE], cwd=str(wt), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def dirty_set(wt):
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(wt), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failure_sentences(out):
    """The node's own failure sentence(s): `Error: pb413: <sentence>`.

    Matched on that line only. A stack frame, a log line or a summary that happens to carry the
    same words cannot credit an arm the node never reached.
    """
    pattern = re.compile(r"^Error: pb413: (.*)$")
    return [hit.group(1) for hit in (pattern.match(line) for line in out.splitlines()) if hit]


def main(argv):
    opts = parse_argv(argv)
    if opts is None:
        return 64
    wt = pathlib.Path(opts["worktree"]).resolve()
    if not (wt / "web").is_dir():
        print("not a worktree: " + str(wt))
        return 64
    log_path = opts["log"]

    baseline = dirty_set(wt)
    rows = []
    logs = []

    rc, out = run_node(wt)
    clean_ok = rc == 0 and not failure_sentences(out)
    rows.append((NODE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%d)" % rc, rc))
    logs.append("===== %s clean (rc=%d)\n%s" % (NODE, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)

    for name, rel, old, new, arm in MUTANTS:
        target = wt / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(wt)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set(wt) != baseline
        fails = failure_sentences(out)
        red_ok = rc != 0 and len(fails) == 1 and fails[0] == arm
        if red_ok and restored and not drift:
            verdict = "PASS(red " + arm.split(" ", 1)[0] + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not fails:
                reasons.append("no 'Error: pb413:' line")
            elif len(fails) != 1:
                reasons.append("%d failure sentences: %s" % (len(fails), fails))
            elif fails[0] != arm:
                reasons.append("red a different sentence: " + fails[0][:160])
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== %s (node, rc=%d)\n%s" % (name, rc, out))

    width = max(len(row[0]) for row in rows)
    print()
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-46s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if log_path:
        pathlib.Path(log_path).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + log_path)
    print("\nPB413_MUTANTS " + ("OK" if not bad else "FAIL") + " - " +
          str(len(rows) - len(bad)) + "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
