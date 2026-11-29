#!/usr/bin/env python3
"""PB-386 mutant battery - the peace-break sentence must name the side that LAUNCHED.

The claim (PM 10964, filed as PB-386): the line the other seat reads, "X has broken the peace: the
war is on again.", names the side that pressed Begin Hostilities - every seat, every direction, and
never the seat that is reading it. This battery proves the pins for that sentence are armed: each
mutant restores a plausible defect and the pin must go red naming that defect.

  M-1 (note-swapped)      peaceBrokenNote puts the OTHER side's name in the sentence
  M-2 (voice-flipped)     log.mjs gives the accusation to the acting seat and its own act to the foe
  M-3 (event-side-flipped) resumeWar files the enemy as the breaker on the event and on the state

Pin: web/test/nodes/_only.mjs pb245_peace_control.mjs  (both directions, both voices, one room)
Usage: python3 web/test/mutants/pb386_peace_names_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and the pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

args = [a for a in sys.argv[1:] if not a.startswith("--")]
WT = pathlib.Path(args[0] if args else os.environ.get("PB386_WT", ".")).resolve()
PEACE = WT / "web/server/peace.mjs"
LOG = WT / "web/server/log.mjs"
PIN = "web/test/nodes/_only.mjs"
PIN_CASE = "pb245_peace_control.mjs"

NOTE_WHO = '  const who = side === "blue" ? "Blue" : side === "red" ? "Red" : "The other side";'
NOTE_WHO_MUT = '  const who = side === "blue" ? "Red" : side === "red" ? "Blue" : "The other side"; // MUTANT M-1'

VOICE = ('        if (mine) push("you began hostilities; the war is on again");\n'
         '        else push(String(event.note || "the peace is broken; the war is on again"));')
VOICE_MUT = ('        if (mine) push(String(event.note || "the peace is broken; the war is on again"));\n'
             '        else push("you began hostilities; the war is on again"); // MUTANT M-2')

EVENT_SIDE = '    events: [{ type: "peace_broken", side, round: at, note: peaceBrokenNote(side) }],'
EVENT_SIDE_MUT = ('    events: [{ type: "peace_broken", side: side === "blue" ? "red" : "blue", round: at,'
                  ' note: peaceBrokenNote(side) }], // MUTANT M-3')

# The arm each red must carry: the pin's own message for the direction the mutant breaks.
MUTANTS = [
    ("M-1-note-swapped", PEACE, NOTE_WHO, NOTE_WHO_MUT, r"the other seat's line"),
    ("M-2-voice-flipped", LOG, VOICE, VOICE_MUT, r"the acting seat's line"),
    ("M-3-event-side-flipped", PEACE, EVENT_SIDE, EVENT_SIDE_MUT, r"the acting seat's line"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb386-mut-")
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
    for name, path, old, new, arm in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            path.write_bytes(original)
        hit = bool(re.search(arm, out))
        verdict = "PASS(red)" if (rc != 0 and hit) else "FAIL(%s)" % ("green" if rc == 0 else "red, wrong arm")
        rows.append((name, verdict, rc, out))

    log = os.environ.get("PB386_LOG", "")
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
