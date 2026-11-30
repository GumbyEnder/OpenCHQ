#!/usr/bin/env python3
"""PB-392 mutant battery - put the wire id back in a player sentence and the pins must notice.

PB-392 moved the Buy panel's arm/tool sentences out of app.js's click closures into
`command.mjs` (`armPrompt` / `toolUseText`), made them print the row's own label, and put the
explosion point back on the killer's purchase line (`purchaseText(kind, at, cash, to)`), with the
launch capital's name supplied by `buyKiller`'s ack. This battery restores each defect in turn and
runs the pin that owns it:

  M-1  command.mjs  armPrompt's label back to the raw `row.kind`      -> pb240 arm-label arms red
  M-2  command.mjs  toolUseText back to the raw `kind`                -> pb240 tool arms red
  M-3  command.mjs  purchaseText drops `to` (the pre-PB-392 line)     -> pb240 both-ends arm red
  M-4  satellite.mjs  buyKiller sends no `label`                      -> pb377 ack arm red

Every pin runs on the clean tree first (must be green) and again under the mutation, so a red that
was already there cannot be credited to the mutant. "red as required" means rc != 0 AND the first
reported failure carries the arm's own sentence.

Usage:  python3 pb392_arm_toast_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and every pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened. OPENCHQ_DATA (the
extracted board) is inherited.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB392_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB392_WT", ".")).resolve()

# (name, file, old text, mutant text, node, the phrase the red must carry)
MUTANTS = [
    (
        "M-1-arm-prompt-wire-id", "web/public/command.mjs",
        "  const label = unitLabel(row && row.kind);",
        '  const label = String(row && row.kind);  // MUTANT M-1: the toast prints the wire id again',
        "pb240_shop_text.mjs", "arm prompt",
    ),
    (
        "M-2-tool-toast-wire-id", "web/public/command.mjs",
        '  return "Use " + unitLabel(kind) + ".";',
        '  return "Use " + String(kind) + ".";  // MUTANT M-2: the tool toast prints the wire id',
        "pb240_shop_text.mjs", "tool toast",
    ),
    (
        "M-3-purchase-drops-target", "web/public/command.mjs",
        "  if (cellTo) {",
        "  if (false && cellTo) {  // MUTANT M-3: the ack's explosion point is dropped again",
        "pb240_shop_text.mjs", "the killer line names both ends",
    ),
    (
        "M-4-ack-drops-label", "web/server/satellite.mjs",
        '  const label = from.name ? String(from.name).trim() : "";',
        '  const label = "";  // MUTANT M-4: the ack stops naming the launch capital',
        "pb377_killer_sat.mjs", "the buy ack names the launch capital",
    ),
]


def run_pin(node):
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb392-mut-")
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", node], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    nodes = sorted({row[4] for row in MUTANTS})
    for node in nodes:
        rc, out = run_pin(node)
        rows.append((node + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
        if rc != 0:
            print("the clean tree is already red for %s - the mutant proves nothing" % node)

    for name, rel, old, new, node, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin(node)
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-28s %s%s" % (name, verdict, tail))
    mutated = [row for row in rows if not row[0].endswith("-clean")]
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(mutated), len(mutated) - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
