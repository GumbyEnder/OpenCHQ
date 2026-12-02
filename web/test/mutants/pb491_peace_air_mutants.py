#!/usr/bin/env python3
"""PB-491 mutant battery - the cold war refuses an air mission and it costs nothing.

web/test/nodes/pb491_peace_air.mjs grades, through sendMission (the page's one mission door):
  (a) a strike at peace is refused with exactly "Only during war" and the match is byte-identical;
  (b) a patrol at peace the same; (c) a paradrop the same;
  (d) a TRANSFER at peace still flies (a transfer is not a mission - PB-245 AC5);
  (e) at war nothing changed: a strike flies and costs the aircraft its rounds;
  (f) the literal is catalogue[0x009] of CHQ_unpacked.EXE, and catalogue[0x0ba] is its sibling
      "air missions during war only" (the exe's other half of the same refusal).

Three mutants:
  M-1 peace-gate-dropped     the door forgets the peace test                        -> (a)
  M-2 every-mode-gated       the gate also swallows a transfer                       -> (d)
  M-3 wrong-literal          the refusal prints the bar's 0xba sentence              -> (a)

M-3 is the one that matters for the card's wording: the exe has TWO strings for this refusal, so a
port that prints the other one is still wrong on the card's literal. M-2 is the scope pin: "air
missions" must not eat the aircraft's own rebase.

"red as required" means rc != 0 AND the output carries EVERY arm listed for that mutant. The clean
tree is graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb491_peace_air_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb491_peace_air_mutants", env_prefix="PB491")

NODE = "pb491_peace_air.mjs"
RUNNER = "web/test/run-one-node.mjs"
AIR = "web/server/air.mjs"

MUTANTS = [
    (
        "M-1-peace-gate-dropped", AIR,
        '  if (match && !match.over && peaceActive(match)) return { error: "Only during war" };',
        "  // MUTANT M-1: the cold war no longer refuses a mission",
        NODE, "pb491: (a)",
    ),
    (
        "M-2-every-mode-gated", AIR,
        '  if (String(mode) === "transfer") return transferPlane(match, side, pieceId, target);',
        '  if (match && !match.over && peaceActive(match)) return { error: "Only during war" };'
        "  // MUTANT M-2: a transfer is swallowed by the mission gate too",
        NODE, "pb491: (d)",
    ),
    (
        "M-3-wrong-literal", AIR,
        '  if (match && !match.over && peaceActive(match)) return { error: "Only during war" };',
        '  if (match && !match.over && peaceActive(match)) return { error: "air missions during war only" };'
        "  // MUTANT M-3: the bar's 0xba sentence instead of the card's 0x009",
        NODE, "pb491: (a)",
    ),
]


def run_node(node):
    proc = subprocess.run(["node", RUNNER, str(WT), node], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []

    rc, out = run_node(NODE)
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, node, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(node)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> " + node, verdict, rc))
        logs.append("===== " + name + " (" + node + ", rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB491_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
