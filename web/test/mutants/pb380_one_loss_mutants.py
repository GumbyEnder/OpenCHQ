#!/usr/bin/env python3
"""PB-380 mutant battery - one mutant per arm of the one-loss pin.

Claim: every arm the pin stands on has a defect that puts the old (or the reported) behaviour back,
and the pin names that arm. A mutant that stays green means the arm does not exist.

  M-1 (n2-payday)     the per-piece "already told" gate is removed: a re-emit on the next payday reads
  M-2 (n1-seeded-run) the overrun arm speaks for a loss the destroyed event already named
  M-3 (n3-resume)     the room save drops the loss memory, so a reload forgets what it told
  M-4 (n1-seeded-run) the loss line stops carrying its piece id
  M-5 (n2-payday)     a line is pushed but the piece is never marked told
  M-6 (n4-two-deaths) the dedupe is keyed on the CELL, so two real deaths on one cell collapse

Usage: python3 pb380_one_loss_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB380_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB380_WT", ".")).resolve()

LOG_MJS = WT / "web/server/log.mjs"
ROOMS = WT / "web/server/rooms.mjs"
PIN = WT / "web/test/run-one-node.mjs"  # ships with the pin (PB-382 gate bounce, frodo 11034)
NODE = "pb380_one_loss.mjs"

GATE = '    if (list.length && list.every(earlier)) return false;'
PIECE = '      line.piece = list[0];'
MARK = '      if (!earlier(id)) seatTold[id] = lineTurn;'
OVERRUN_TOLD = ('          if (lostTold.has(String(side) + ":" + roundCellOf(event))) break;\n'
                '          pushLoss((count === 1 ? "lost " + unitPhrase(event.kind) : "lost " + count + " units") + where, ids, cell);')
OVERRUN_DIRECT = ('          push((count === 1 ? "lost " + unitPhrase(event.kind) : "lost " + count + " units") + where, null, null, cell); // MUTANT M-2')

# (name, arm, [(file, old, new), ...])
MUTANTS = [
    ("M-1-told-gate-removed", "n2-payday", [(LOG_MJS, GATE, "    // MUTANT M-1: the per-piece gate is gone")]),
    ("M-2-overrun-ignores-the-told-loss", "n1-seeded-run", [(LOG_MJS, OVERRUN_TOLD, OVERRUN_DIRECT)]),
    ("M-3-room-save-drops-the-loss-memory", "n3-resume", [(ROOMS, "  return {\n    ...rest,\n    siteIds,", "  return {\n    ...rest,\n    lossTold: undefined, // MUTANT M-3: the save forgets what the seat was told\n    siteIds,")]),
    ("M-4-line-drops-the-piece-id", "n1-seeded-run", [(LOG_MJS, PIECE, "      // MUTANT M-4: the line no longer names the piece")]),
    ("M-5-piece-never-marked-told", "n2-payday", [(LOG_MJS, MARK, "      // MUTANT M-5: the piece is never recorded as told")]),
    ("M-6-dedupe-keyed-on-the-cell", "n4-two-deaths", [(LOG_MJS,
                                                        '        } else if (mine) pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, event.pieceId, cell);',
                                                        '        } else if (mine) pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, "at:" + event.x + "," + event.y, cell); // MUTANT M-6: cells, not pieces')]),
]


def run_node(node):
    proc = subprocess.run(
        ["node", PIN, str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node(NODE)
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for entry in MUTANTS:
        name, arm, edits = entry
        originals = {}
        applied = []
        ok_apply = True
        for path, old, new in edits:
            original = originals.get(path) or path.read_bytes()
            originals[path] = original
            text = path.read_bytes().decode("utf-8")
            if text.count(old) != 1:
                rows.append((name, "FAIL(NOT FOUND x%d in %s)" % (text.count(old), path.name), None, ""))
                ok_apply = False
                break
            path.write_bytes(text.replace(old, new).encode("utf-8"))
            applied.append(path)
        if not ok_apply:
            for path in applied:
                path.write_bytes(originals[path])
            continue
        try:
            rc, out = run_node(NODE)
        finally:
            for path, original in originals.items():
                path.write_bytes(original)
        hit = re.search(r"Error: \(([a-z0-9-]+)\)", out)
        ok = bool(hit) and hit.group(1) == arm
        verdict = "PASS(red %s)" % arm if (rc != 0 and ok) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the %s arm (saw %s)" % (arm, hit.group(1) if hit else "no arm tag"))
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-44s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
