#!/usr/bin/env python3
"""PB-463 mutant battery - the repel line fires on the failure, never on the success.

web/test/nodes/pb463_repelled_air.mjs grades the producer against real sendMission orders:
  (a) an enemy strike that lands nothing reads "We repelled an air mission" exactly once, bar:true;
  (b) a successful enemy strike does NOT read it (the defender keeps "an enemy strike went in");
  (c) our own strike reads "an aircraft flew a strike" and never the repel sentence;
  (d) the line is untagged, ring-worthy, and painted at levels 3/2/1/0;
  (e) rebuilding the round is idempotent (invariant: the producer keeps no memory, so there is no
      seam to mutate - it is graded, not armed);
  (f) an enemy strike out of sight reads nothing.

Five mutants:
  M-1 fires-on-success      every enemy strike reads repelled                -> (b) red
  M-2 never-repels          no enemy strike ever reads repelled              -> (a) red
  M-3 not-on-bar            the repel line loses bar:true                    -> (d) red
  M-4 repel-on-the-attacker the attacker reads the defender's sentence       -> (c) red
  M-5 no-sight-gate         an unseen enemy strike reaches the defender      -> (f) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb463_repelled_air_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb463_repelled_air_mutants", env_prefix="PB463")

NODE = "pb463_repelled_air.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-fires-on-success", "web/server/log.mjs",
        '        } else if (landedStrikes.has(String(event.pieceId))) {',
        "        } else if (false) {  // MUTANT M-1: a strike that hit also reads repelled",
        "(b)",
    ),
    (
        "M-2-never-repels", "web/server/log.mjs",
        '        } else if (landedStrikes.has(String(event.pieceId))) {',
        "        } else if (true) {  // MUTANT M-2: the failure sentence never prints",
        "(a)",
    ),
    (
        "M-3-not-on-bar", "web/server/log.mjs",
        '          push("We repelled an air mission", null,\n            "repelled:" + String(event.pieceId) + ":" + Number(event.round ?? turn), null, true);',
        '          push("We repelled an air mission", null,\n            "repelled:" + String(event.pieceId) + ":" + Number(event.round ?? turn), null, false);  // MUTANT M-3',
        "(d)",
    ),
    (
        "M-4-repel-on-the-attacker", "web/server/log.mjs",
        '        if (mine) {\n          push("an aircraft flew a strike", null, null, null, true);',
        '        if (mine) {\n          push("We repelled an air mission", null, null, null, true);  // MUTANT M-4',
        "(c)",
    ),
    (
        "M-5-no-sight-gate", "web/server/log.mjs",
        '      case "strike": {\n        if (!mine && !legible(match, side, event)) break;',
        '      case "strike": {\n        // MUTANT M-5: the defender hears an enemy strike it cannot see',
        "(f)",
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB463_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
