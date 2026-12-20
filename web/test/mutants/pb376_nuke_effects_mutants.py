#!/usr/bin/env python3
"""PB-376 mutant battery - one mutant per nuke rule, plus one for the page's burned ground.

Each mutant restores a defect in ONE rule and the pin's own arm must notice it:

  M-1  (a-blast)      nukeStrike stops levelling the cities/bases/oil fields in the square
  M-2  (b-attrition)  wasteland loses its zero floor and stops holding at the 20% line
  M-3  (c-switch)     the two switch directions are swapped (firer's city goes to the enemy)
  M-4  (a-blast)      the page's ground overlay stops painting the room's burned cells

Usage:  python3 pb376_nuke_effects_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte, and the pin runs
against a throwaway OPENCHQ_WEB_DATA so the real account database is never opened.
"""
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb376_nuke_effects_mutants", env_prefix="PB376")
STRIKE = WT / "web/server/nukestrike.mjs"
MOVE = WT / "web/server/move.mjs"
AFTER = WT / "web/server/aftermath.mjs"
RENDER = WT / "web/public/render.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    # M-1 arms on seam, not a-blast: PB-391's seam block runs first and asserts the disc's
    # site-levelling (strike.sites must carry the seam city), so emptying the caught gate
    # reddens it before a-blast's levelled-set check (line 209) ever runs. nukeStrike returns
    # `sites: doomed`, and doomed is built solely by this gate, so seam and a-blast read the
    # same list; there is no caught-gate mutation that reddens a-blast while seam stays green.
    # The mutation still removes exactly the levelling - only the arm that catches it moved.
    ("M-1-blast-levels", STRIKE,
     '    const caught = DESTROYABLE.has(String(site.kind)) && inDisc(at, site, dist2);',
     '    const caught = false; // MUTANT M-1: the blast levels nothing',
     "seam"),
    ("M-2-wasteland-floor", MOVE,
     '    const floored = name !== "wasteland" && (tableByte & 0x80) === 0;',
     '    const floored = (tableByte & 0x80) === 0; // MUTANT M-2: wasteland keeps the 20% floor',
     "b-attrition"),
    ("M-3-switch-direction", AFTER,
     '    const to = from === firer ? null : enemy;',
     '    const to = from === firer ? enemy : null; // MUTANT M-3: the two directions are swapped',
     "c-switch"),
    ("M-4-ground-overlay", RENDER,
     '      if (at < 0 || at >= cells.length || cells[at] === wastelandId) continue;\n'
     '      cells[at] = wastelandId;',
     '      if (at < 0 || at >= cells.length || cells[at] === wastelandId) continue;\n'
     '      // MUTANT M-4: the page does not paint the burned cell',
     "a-blast"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb376-mut-")
    proc = subprocess.run(
        ["node", PIN, "pb376_nuke_effects.mjs"], cwd=str(WT), env=env,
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
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        found = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm" % arm)
        rows.append((name, verdict, rc, out))

    log = LOG
    if log:
        pathlib.Path(log).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        tail = ""
        if code not in (0, None):
            hit = re.search(r"Error: .*", body)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-22s %s%s" % (name, verdict, tail))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
