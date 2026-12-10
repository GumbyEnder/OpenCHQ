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
  M-7 (n1-contact-attempt) the p.23 PINNED word is a movement gate again (PM 14608 mutant)
  M-8 (n6-contact-win) the same pin gate, run on the contact arm alone - PM 14608 says the gate reds (c) too
  M-9 (n6-contact-win) the overrun kill no longer steps the tank into the cell it cleared
  M-10 (n1-seeded-run) the overrun kill is credited to the wrong piece (victim as its own killer)

Usage: python3 pb380_one_loss_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb380_one_loss_mutants", env_prefix="PB380")

LOG_MJS = WT / "web/server/log.mjs"
ROOMS = WT / "web/server/rooms.mjs"
PIN = WT / "web/test/run-one-node.mjs"  # ships with the pin (PB-382 gate bounce, frodo 11034)
NODE = "pb380_one_loss.mjs"

GATE = '    if (list.length && list.every(earlier)) return false;'
PIECE = '      line.piece = list[0];'
MARK = '      if (!earlier(id)) seatTold[id] = lineTurn;'
# PB-709 re-anchored M-2: log.mjs's loser branch now drops the piece ids a `destroyed` event already
# named (PB-701's one-line fix), so the old single-pair anchor no longer exists. The mutant keeps its
# meaning - the overrun arm speaks for a loss the destroyed event already told - by removing the cell
# gate AND the piece filter in two edits.
OVERRUN_GATE = '          if (lostTold.has(String(side) + ":" + roundCellOf(event))) break;'
OVERRUN_GATE_OFF = '          // MUTANT M-2a: the cell gate is gone'
OVERRUN_FILTER = '          const remaining = ids.filter((id) => !lostPieces.has(String(side) + ":" + String(id)));'
OVERRUN_FILTER_OFF = '          const remaining = ids; // MUTANT M-2b: the destroyed ids are not dropped'
MOVE = WT / "web/server/move.mjs"
PIN_GATE = """    if (inactiveRounds(piece, match.round) > 0) continue;
    if (piece.pinned === true) continue; // MUTANT M-7: the p.23 status word is a movement gate again
    // Manual p.22 pinning is a METER fact"""
NO_STEP = """            piece.overrunBy = null;
            piece.overrunCell = null;
            piece.path = []; // MUTANT M-9: the kill no longer steps the tank in
            stopped = true;
            break;
          } else if (hullHit.dead) {"""
NO_STEP_OLD = """            piece.overrunBy = null;
            piece.overrunCell = null;
          } else if (hullHit.dead) {"""
INACTIVE = """    if (inactiveRounds(piece, match.round) > 0) continue;
    // Manual p.22 pinning is a METER fact"""

# (name, arm, [(file, old, new), ...], env=None)
MUTANTS = [
    ("M-1-told-gate-removed", "n2-payday", [(LOG_MJS, GATE, "    // MUTANT M-1: the per-piece gate is gone")]),
    ("M-2-overrun-ignores-the-told-loss", "n1-seeded-run", [(LOG_MJS, OVERRUN_GATE, OVERRUN_GATE_OFF),
                                                             (LOG_MJS, OVERRUN_FILTER, OVERRUN_FILTER_OFF)]),
    ("M-3-room-save-drops-the-loss-memory", "n3-resume", [(ROOMS, "  return {\n    ...rest,\n    siteIds,", "  return {\n    ...rest,\n    lossTold: undefined, // MUTANT M-3: the save forgets what the seat was told\n    siteIds,")]),
    ("M-4-line-drops-the-piece-id", "n1-seeded-run", [(LOG_MJS, PIECE, "      // MUTANT M-4: the line no longer names the piece")]),
    ("M-5-piece-never-marked-told", "n2-payday", [(LOG_MJS, MARK, "      // MUTANT M-5: the piece is never recorded as told")]),
    ("M-6-dedupe-keyed-on-the-cell", "n4-two-deaths", [(LOG_MJS,
                                                        '        } else if (mine) pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, event.pieceId, cell);',
                                                        '        } else if (mine) pushLoss("lost " + (event.kind ? unitPhrase(event.kind) : "a unit") + where + why, "at:" + event.x + "," + event.y, cell); // MUTANT M-6: cells, not pieces')]),
    # PM 14608 mutants. One product edit (the p.23 word becomes a movement gate) must red BOTH the
    # soak's contact census (b) and the scripted contact win (c); the arm split is how each is shown.
    ("M-7-pinned-is-a-movement-gate", "n1-contact-attempt", [(MOVE, INACTIVE, PIN_GATE)]),
    ("M-8-pinned-gate-reds-the-contact-win", "n6-contact-win", [(MOVE, INACTIVE, PIN_GATE)], {"PB380_ARMS": "contact"}),
    ("M-9-overrun-kill-does-not-step", "n6-contact-win", [(MOVE, NO_STEP_OLD, NO_STEP)], {"PB380_ARMS": "contact"}),
    # PB-709 (PM 14919 §3): the staged soak kill must still go red if the kill is credited to the
    # wrong piece. The arrival's `destroyed` event names the loser and its killer; this mutant
    # credits the victim as its own killer, which the fixture's credit arm reads off the event.
    ("M-10-kill-credited-to-the-wrong-piece", "n1-seeded-run", [(MOVE,
        '              type: "destroyed", side: occupant.side, pieceId: occupant.id, by: piece.id,',
        '              type: "destroyed", side: occupant.side, pieceId: piece.id, by: occupant.id, // MUTANT M-10: the kill is credited to the wrong piece')]),
]


def run_node(node, env=None):
    proc = subprocess.run(
        ["node", PIN, str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={**os.environ, **(env or {})},
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node(NODE)
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for entry in MUTANTS:
        name, arm, edits = entry[:3]
        env = entry[3] if len(entry) > 3 else None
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
            rc, out = run_node(NODE, env)
        finally:
            for path, original in originals.items():
                path.write_bytes(original)
        hit = (re.search(r"ONE_CTX_FAIL [^:]+: \(([a-z0-9-]+)\)", out)
               or re.search(r"Error: \(([a-z0-9-]+)\)", out))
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
            hit = re.search(r"ONE_CTX_FAIL .*|Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-44s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
