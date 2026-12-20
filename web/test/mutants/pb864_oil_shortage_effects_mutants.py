#!/usr/bin/env python3
"""PB-864 mutant battery - one bite per shortage-effect seam the node pins.

web/test/nodes/pb864_oil_shortage_effects.mjs grades:
  (a) the shortage income cut: lost = floor(deficit x cities / lastOut) recomputed independently
      from the observed flow + config scale table, for five city counts on a war-short 1986 side;
      and the metered-era covered branch pays all with penalty 0;
  (b) land grounding at war: an ordered land piece on a dry side is flagged (bit 0), takes no
      fill, stays rooted and keeps its order;
  (c) hulls keep moving: the same dry side's ordered hull is never flagged, fills by its allowance
      to the cap and walks its whole lane-routed path;
  (d) UNVERIFIED: the player's mission door refuses a dry side with the mission-cost error and
      the plane stays.

Four mutants - three in web/server/resources.mjs, one in web/server/air.mjs:
  M-1 income-cut-dropped       the base cut is gone (lost = 0)        -> (a) red
  M-2 land-budget-kept         the war dry gate is dropped            -> (b) red
  M-3 ships-stopped            a short side's hulls flag too          -> (c) red
  M-4 air-door-dropped         the mission-door oil gate is gone      -> (d) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte, md5 before == md5 after, and the worktree is
clean at the end.

Usage:  python3 web/test/mutants/pb864_oil_shortage_effects_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb864_oil_shortage_effects_mutants", env_prefix="PB864")

NODE = "pb864_oil_shortage_effects.mjs"
RUNNER = "web/test/run-one-node.mjs"
RESOURCES = "web/server/resources.mjs"
AIR = "web/server/air.mjs"

MUTANTS = [
    (
        "M-1-income-cut-dropped", RESOURCES,
        '  let lost = Math.floor((deficit * count) / lastOut);\n'
        '  if (scale !== 1) lost = Math.floor(lost * scale);',
        '  let lost = 0; // MUTANT M-1: the shortage income cut is dropped - a short side keeps every city\n'
        '  if (scale !== 1) lost = Math.floor(lost * scale);',
        "(a)",
    ),
    (
        "M-2-land-budget-kept", RESOURCES,
        '      if (wallet <= 0) {\n'
        '        piece.meterDry = true;\n'
        '        continue;\n'
        '      }',
        '      if (false && wallet <= 0) { // MUTANT M-2: the war dry gate is dropped - a dry land piece fills\n'
        '        piece.meterDry = true;\n'
        '        continue;\n'
        '      }',
        "(b)",
    ),
    (
        "M-3-ships-stopped", RESOURCES,
        '    piece.meter = Math.min(cap, meter + allow);\n'
        '    piece.meterDry = false;\n'
        '  }\n'
        '  return { paid, wallet, short };',
        '    if (short && code >= 5) {\n'
        "      piece.meterDry = true; // MUTANT M-3: a short side's hulls flag too - ships stop while short\n"
        '      piece.meter = 0;\n'
        '    } else {\n'
        '      piece.meter = Math.min(cap, meter + allow);\n'
        '      piece.meterDry = false;\n'
        '    }\n'
        '  }\n'
        '  return { paid, wallet, short };',
        "(c)",
    ),
    (
        "M-4-air-door-dropped", AIR,
        '    const bill = spendOil(match, side, missionOil);\n'
        '    if (!bill.ok) {',
        '    const bill = spendOil(match, side, missionOil);\n'
        '    if (false && !bill.ok) { // MUTANT M-4: the mission-door oil gate is dropped - a plane flies on credit',
        "(d)",
    ),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=240)
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    touched = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        touched.append((name, rel, before))
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        after = md5(target)
        if before != after:
            rows.append((name + "-restore", "FAIL(md5 %s != %s)" % (before, after), -1))
        found = arm in out
        verdict = "PASS(red %s, md5 %s restored)" % (arm, after[:8]) if (rc != 0 and found and before == after) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ", md5 " + before + " -> " + after + ")\n" + out)

    # The worktree must be clean: no mutant may leave a byte behind.
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=60)
    dirty = [line for line in proc.stdout.splitlines() if line.strip() and "pb864" not in line]
    rows.append(("worktree-clean", "PASS" if not dirty else "FAIL(" + "; ".join(dirty) + ")", 0 if not dirty else 1))

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB864_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())