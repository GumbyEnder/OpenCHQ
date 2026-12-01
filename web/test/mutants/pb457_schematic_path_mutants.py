#!/usr/bin/env python3
"""PB-457 mutant battery - the schematic path's two tokens each have a bite.

web/test/nodes/pb457_schematic_path.mjs paints a board with MISSING cells (board.source ===
"missing") with a hovered unit that has a route, and reads the frame's layer list. Four seams:

  M-1-caption-token-before-pieces  the caption token is recorded before `pieces` -> (3) red, the order
                                   a pin exists to hold
  M-2-no-hover-route               the schematic path stops painting the hover route -> (2) red
  M-3-no-caption-token             the caption is painted but its token is dropped -> (3) red, the
                                   card's "pins both tokens" half
  M-4-hardcoded-layers             the old six-token literal comes back -> (2) red, the defect itself

Each mutant must red on ITS OWN arm: rc != 0 AND the arm's sentence in the output. The clean tree is
graded first and the tree is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb457_schematic_path_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after. OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb457_schematic_path_mutants", env_prefix="PB457")

NODE = "pb457_schematic_path.mjs"
RUNNER = "web/test/run-one-node.mjs"
RENDER = "web/public/render.mjs"

MUTANTS = [
    (
        "M-1-caption-token-before-pieces", RENDER,
        '      if (hoverCaption) flatLayers.push("hoverPathCaption");',
        '      if (hoverCaption) flatLayers.splice(flatLayers.indexOf("pieces"), 0, "hoverPathCaption");',
        "painted BEFORE the badges",
    ),
    (
        "M-2-no-hover-route", RENDER,
        "    const hoverPath = hoverVisible\n"
        "      ? paintPreview(ctx, opts.hoverPath || null, flat,",
        "    const hoverPath = 0 && hoverVisible\n"
        "      ? paintPreview(ctx, opts.hoverPath || null, flat,",
        "paints no hover route",
    ),
    (
        "M-3-no-caption-token", RENDER,
        '      if (hoverCaption) flatLayers.push("hoverPathCaption");',
        '      if (hoverCaption) { /* MUTANT M-3: the caption is drawn, its token is dropped */ }',
        "paints no hover caption",
    ),
    (
        "M-4-hardcoded-layers", RENDER,
        "      hoverCaption, selection, theme: theme.id, layers: flatLayers,",
        '      hoverCaption, selection, theme: theme.id,\n'
        '      layers: ["board", "preview", "pieces", "pending", "selection", "capitals"],',
        "paints no hover route",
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
    print("\nPB457_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
