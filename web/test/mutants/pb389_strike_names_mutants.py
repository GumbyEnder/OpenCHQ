#!/usr/bin/env python3
"""PB-389 mutant battery - the strike's own log line must name the side that FIRED.

The claim (PM 10984, card PB-389): a launch reads "you (Blue) launched a nuke" on the firing seat's
pane and "Blue launched a nuke" on the other seat's, so no reader has to infer the actor from the
peace line or from which pane they happen to be looking at. This battery proves the pins for that
sentence are armed: each mutant restores a plausible defect and the pin must go red naming it.

  M-1 (nameless-wording)  the pre-card text comes back ("a nuke was launched" / "an enemy nuke ...")
  M-2 (reader-not-actor)  the name is the READING seat's instead of the firer's
  M-3 (voice-dropped)     both panes read the actor's name, and the firing seat loses "you (Blue)"

Pin: web/test/nodes/_only.mjs pb389_strike_names_firer.mjs
Usage: python3 web/test/mutants/pb389_strike_names_mutants.py [<worktree>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

pos = [a for a in sys.argv[1:] if not a.startswith("--")]
WT = pathlib.Path(pos[0] if pos else os.environ.get("PB389_WT", ".")).resolve()
LOG = WT / "web/server/log.mjs"
PIN = "web/test/nodes/_only.mjs"
PIN_CASE = "pb389_strike_names_firer.mjs"

NAME = '        const who = event.side === "blue" ? "Blue" : event.side === "red" ? "Red" : "the other side";'
LINE = '        push(mine ? "you (" + who + ") launched a nuke" : who + " launched a nuke");'

NAME_MUT = '        const who = side === "blue" ? "Blue" : side === "red" ? "Red" : "the other side"; // MUTANT M-2'
LINE_MUT = '        push(mine ? "a nuke was launched" : "an enemy nuke was launched"); // MUTANT M-1'
VOICE_MUT = '        push(who + " launched a nuke"); // MUTANT M-3'

MUTANTS = [
    ("M-1-nameless-wording", LINE, LINE_MUT, r"firing seat's line should name its own side"),
    ("M-2-reader-not-actor", NAME, NAME_MUT, r"other seat's line should name the FIRER"),
    ("M-3-voice-dropped", LINE, VOICE_MUT, r"firing seat's line should name its own side"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb389-mut-")
    proc = subprocess.run(
        ["node", PIN, PIN_CASE], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, old, new, arm in MUTANTS:
        original = LOG.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        LOG.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            LOG.write_bytes(original)
        hit = bool(re.search(arm, out))
        verdict = "PASS(red)" if (rc != 0 and hit) else "FAIL(%s)" % ("green" if rc == 0 else "red, wrong arm")
        rows.append((name, verdict, rc, out))

    log = os.environ.get("PB389_LOG", "")
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"(AssertionError|Error): .*", body)
            tail = "  <- " + hit.group(0)[:150] if hit else ""
        print("%-24s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
