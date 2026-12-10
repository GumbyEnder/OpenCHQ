#!/usr/bin/env python3
"""PB-703 mutant battery - the dedupe pad is the acting piece's movement band.

Subject: web/test/nodes/pb703_dedupe_pad.mjs (and pb695_reinforce_arm.mjs, re-graded at the
recovered band), driven through web/test/run-one-node.mjs. No HTTP.

The card (PM 14827 s4, frodo 14831 s4): modify_movement_cost @ 23aa:0ba2 over the DS:0x2078 ladder
gives the band, (band + 10)^2 is the pad, and the 0x2ff word test and the distance test are the SAME
predicate at 3842. Each mutant cuts one reading of that predicate:

  M-1-bare-sqdist     the +10 pad dropped: radius = band^2, so a band-0 actor pads to 0 and a friend
                      10 cells from the site stops suppressing          -> PB703-zero
  M-2-constant-10     the pad pinned at 10 cells regardless of the band (the "10 spaces" reading):
                      a band-4 actor's 196 collapses to 100             -> PB703-band4
  M-3-saturate-low    the 0x7f arm returns 126 instead of 127 (a 127-entry clamp of the INDEX):
                      126 -> 18496, so a friend at 18769 stops suppressing -> PB703-saturate

The clean tree must be green, every mutant must red on its OWN arm token, and the tree is restored
byte-for-byte after every row with git status checked at both ends.

Usage: python3 web/test/mutants/pb703_dedupe_pad_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb703_dedupe_pad_mutants", env_prefix="PB703")
BOT = WT / "web/server/bot.mjs"
PIN = "web/test/run-one-node.mjs"
NODE = "pb703_dedupe_pad.mjs"

PAD_HEAD = "  const pad = movementBand(nearest) + DEDUPE_PAD_CELLS;"
CAP_HEAD = "  if (d > MOVEMENT_BAND_ABOVE) return MOVEMENT_BAND_CAP;"

MUTANTS = [
    ("M-1-bare-sqdist", BOT, PAD_HEAD,
     "  const pad = movementBand(nearest); // MUTANT M-1: the +10 pad dropped", "PB703-zero"),
    ("M-2-constant-10", BOT, PAD_HEAD,
     "  const pad = DEDUPE_PAD_CELLS; // MUTANT M-2: a constant 10-cell pad", "PB703-band4"),
    ("M-3-saturate-low", BOT, CAP_HEAD,
     "  if (d > MOVEMENT_BAND_ABOVE) return MOVEMENT_BAND_CAP - 1; // MUTANT M-3: 126",
     "PB703-saturate"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb703-mut-")
    proc = subprocess.run(
        ["node", PIN, ".", NODE], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def dirty():
    proc = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                          stdout=subprocess.PIPE, text=True)
    return [line for line in proc.stdout.splitlines() if line.strip()]


def main():
    start_dirty = dirty()
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - the mutants prove nothing")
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
        found = (arm + ":") in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    end_dirty = dirty()
    if end_dirty != start_dirty:
        rows.append(("M4-tree-clean", "FAIL(tree changed: %s)" % "; ".join(end_dirty), None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:180] if hit else ""
        print("%-20s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
