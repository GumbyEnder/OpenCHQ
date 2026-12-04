#!/usr/bin/env python3
"""PB-555 s2 mutant battery - one mutant per encoded fact, and the pin's own arm must red.

  M-1  (a-weights)  the sweep reads one global magnitude instead of the measured per-country nibble
  M-2  (b-bias)     the halving compares against the COUNTRY's own attitude, not the slot's
  M-3  (c-alias)    the boom_x byte window is read as word 0 for every slot
  M-4  (d-skip)     the two belligerents are swept
  M-5  (e-unverified) an empty 5x5 window is read as a plain slot instead of being marked
  M-6  (c-freeze)   the recorder overwrites word 0 instead of appending
  M-7  (h-codec)    the report claims the draw is encoded (the fixed-count statement is lost)

Usage:  python3 web/test/mutants/pb555_sweep_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb555_sweep_mutants", env_prefix="PB555")
AFTER = WT / "web/server/aftermath.mjs"
PIN = "web/test/nodes/_only.mjs"

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-one-magnitude", AFTER,
     '    const base = weights ? weights[country] : attitudeShift();',
     '    const base = attitudeShift(); // MUTANT M-1: one global magnitude',
     "a-weights"),
    ("M-2-own-attitude", AFTER,
     '    if (base <= limit) {',
     '    if (base <= Math.abs(before)) { // MUTANT M-2: own attitude, not the slot',
     "b-bias"),
    ("M-3-window-word0", AFTER,
     '  const raw = offset % 2 === 0 ? packed & 0xff : (packed >> 8) & 0xff;',
     '  const raw = packed & 0xff; // MUTANT M-3: every slot reads word 0',
     "c-alias"),
    ("M-4-no-skip", AFTER,
     '    if (skip.countries.has(country)) { skipped.push(country); continue; }',
     '    if (false) { skipped.push(country); continue; } // MUTANT M-4: belligerents swept',
     "d-skip"),
    ("M-5-gap-silent", AFTER,
     '    gap = "no-site-in-window";',
     '    gap = null; // MUTANT M-5: the empty window is read as a slot',
     "e-unverified"),
    ("M-6-overwrite", AFTER,
     '  state.boomX.push(((y & 0xff) << 8) | (x & 0xff));',
     '  state.boomX = [((y & 0xff) << 8) | (x & 0xff)]; // MUTANT M-6: word 0 is overwritten',
     "c-freeze"),
    ("M-7-codec-claims-draw", AFTER,
     '    .replace(/\\{fixedMoved\\}/g, String(fixedMoved))',
     '    .replace(/\\{fixedMoved\\}/g, String(0)) // MUTANT M-7: the fixed count is lost',
     "h-codec"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb555-mut-")
    proc = subprocess.run(
        ["node", PIN, "pb555_loyalty_sweep.mjs"], cwd=str(WT), env=env,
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
