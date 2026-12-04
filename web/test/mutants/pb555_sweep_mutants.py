#!/usr/bin/env python3
"""PB-555 s2 mutant battery - one mutant per encoded fact, and the pin's own arm must red.

  M-1  (a-weights)  the sweep reads one global magnitude instead of the measured per-country nibble
  M-2  (b-bias)     the halving compares against the COUNTRY's own attitude, not the slot's
  M-3  (c-alias)    the boom_x byte window is read as word 0 for every slot
  M-4  (d-skip)     the two belligerents are swept
  M-5  (e-unverified) an empty 5x5 window is read as a plain slot instead of being marked
  M-6  (c-freeze)   the recorder overwrites word 0 instead of appending
  M-7  (h-codec)    the report claims the draw is encoded (the fixed-count statement is lost)
  M-8  (j-bias)     s2b rider 1: the bias is frozen at the first read instead of re-read per country
  M-9  (i-disc)     s2b rider 2: the scan walks the 5x5 square instead of the 21-cell disc
  M-10 (k-nudge)    s2b rider 3: the nudge gate is the country's attitude parity, not d7e[i] & 1
  M-11 (a-byte)     PB-562: the seed drops the 0x40 sign and adds every record as positive
  M-12 (a-byte)     PB-562: a magnitude of 0 is not read as 1
  M-13 (b-witness)  PB-562: openMatch passes no bytes, so the table opens empty again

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
OPINION = WT / "web/server/opinion.mjs"
MATCH = WT / "web/server/match.mjs"
PIN = "web/test/nodes/_only.mjs"
SWEEP_NODE = "pb555_loyalty_sweep.mjs"
SEED_NODE = "pb562_seed_attitude.mjs"

# (name, file, old, new, the arm text the red must carry[, the pin node])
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
     '  const template = String((weights ? block.statement : block.fallbackStatement) || "");\n  return template\n    .replace(/\\{fixedMoved\\}/g, String(fixedMoved))',
     '  const template = String((weights ? block.statement : block.fallbackStatement) || "");\n  return template\n    .replace(/\\{fixedMoved\\}/g, String(0)) // MUTANT M-7: the fixed count is lost',
     "h-codec"),
    ("M-8-frozen-bias", AFTER,
     '    const read = sweepBias(match, slot);',
     '    const read = firstBias || sweepBias(match, slot); // MUTANT M-8: bias frozen at the first read',
     "j-bias"),
    ("M-9-square-window", AFTER,
     '      if (dx * dx + dy * dy >= 8) continue;',
     '      if (false) continue; // MUTANT M-9: the 5x5 square, corners included',
     "i-disc"),
    ("M-10-attitude-parity-nudge", AFTER,
     '      if (magnitude === 0 && draw && (gate & 1) === 1) magnitude = 1;',
     '      if (magnitude === 0 && (Math.abs(before) & 1) === 1) magnitude = 1; // MUTANT M-10: the retired rule',
     "k-nudge"),
    ("M-11-seed-sign-dropped", OPINION,
     '  const sign = (value & 0x40) !== 0 ? 1 : -1;',
     '  const sign = 1; // MUTANT M-11: every speaking record adds',
     "a-byte", SEED_NODE),
    ("M-12-seed-magnitude-zero", OPINION,
     '  const magnitude = (value & 0x30) >> 4 || 1;',
     '  const magnitude = (value & 0x30) >> 4; // MUTANT M-12: 0 stays 0',
     "a-byte", SEED_NODE),
    ("M-13-seed-unwired", MATCH,
     '        .filter((row) => row && row.byte !== undefined)',
     '        .filter(() => false) // MUTANT M-13: openMatch passes no bytes',
     "b-witness", SEED_NODE),
]


def run_pin(node=SWEEP_NODE):
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb555-mut-")
    proc = subprocess.run(
        ["node", PIN, node], cwd=str(WT), env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_pin()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    rc, out = run_pin(SEED_NODE)
    rows.append(("M0-clean-seed", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree's PB-562 pin is already red - mutants prove nothing")
    for entry in MUTANTS:
        name, path, old, new, arm = entry[:5]
        node = entry[5] if len(entry) > 5 else SWEEP_NODE
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin(node)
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
    # Two clean rows (sweep pin + seed pin) are not mutants; the rest grade one each.
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 2 - len(wrong), len(wrong)))
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
