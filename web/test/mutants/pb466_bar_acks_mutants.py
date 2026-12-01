#!/usr/bin/env python3
"""PB-466 mutant battery - the ring refuses the page's acks, and a new match empties it.

web/test/nodes/pb466_bar_acks.mjs grades:
  (a) the refusal is the `noRing` FLAG, not the wording: the same sentence is kept without it and
      refused with it; a refused line leaves the ring empty and the cursor live;
  (b) PM 11872's counting instrument in node form: four level acks change nothing and Prev lands on
      the newest WARNING; acks on a full ring evict no warning;
  (c) a presence sentence is refused with the flag and kept without it;
  (d) clearBar empties the ring, drops the review, and a later message still enters;
  (e) the page wiring: level ack / room reason / session notices carry the flag, a new room clears
      the ring, and pushBar still TOASTS a refused entry (nothing returns between the ring's verdict
      and the toast).

Six mutants:
  M-1 ring-accepts-all       ringWorthy() stops refusing anything                     -> (a) red
  M-2 level-ack-unmarked     the Message-level ack loses its noRing                  -> (e) red
  M-3 room-reason-unmarked   "<name> left the match." goes back into the ring        -> (e) red
  M-4 new-match-keeps-ring   a new room no longer clears the ring                    -> (e) red
  M-5 clear-keeps-cursor     clearBar empties the lines but leaves the review on     -> (d) red
  M-6 refused-ack-silent     pushBar drops a refused ack instead of toasting it      -> (e) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is graded
first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb466_bar_acks_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb466_bar_acks_mutants", env_prefix="PB466")

NODE = "pb466_bar_acks.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-ring-accepts-all", "web/public/msgbar.mjs",
        "  return !(entry && entry.noRing);",
        "  return true;  // MUTANT M-1: the ring takes the page's acks again",
        "(a)",
    ),
    (
        "M-2-level-ack-unmarked", "web/public/app.js",
        'MESSAGE_LEVEL_MEANING[messageLevel] + ".", { noRing: true });',
        'MESSAGE_LEVEL_MEANING[messageLevel] + ".");  // MUTANT M-2: the level ack enters the ring',
        "(e)",
    ),
    (
        "M-3-room-reason-unmarked", "web/public/app.js",
        "if (message.reason) say(message.reason, { noRing: true });",
        "if (message.reason) say(message.reason);  // MUTANT M-3: the presence sentence enters the ring",
        "(e)",
    ),
    (
        "M-4-new-match-keeps-ring", "web/public/app.js",
        "        clearBar(msgBar);\n        syncMsgBarButtons();\n",
        "        syncMsgBarButtons();  // MUTANT M-4: a new match keeps the last war's ring\n",
        "(e)",
    ),
    (
        "M-5-clear-keeps-cursor", "web/public/msgbar.mjs",
        "  state.sigs = new Set();\n  state.at = -1;\n  return state;",
        "  state.sigs = new Set();\n  return state;  // MUTANT M-5: the review survives the clear",
        "(d)",
    ),
    (
        "M-6-refused-ack-silent", "web/public/app.js",
        "  const kept = pushMessage(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel);\n",
        "  const kept = pushMessage(msgBar, entry, MESSAGE_BAR_KEEP, messageLevel);\n  if (!kept) return 0;  // MUTANT M-6: a refused ack is dropped without a toast\n",
        "(e)",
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
    print("\nPB466_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
