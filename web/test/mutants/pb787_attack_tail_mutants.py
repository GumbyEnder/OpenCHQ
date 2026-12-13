#!/usr/bin/env python3
"""PB-787 mutant battery - the ceiling, the refusal rule, and the engagement cell.

web/test/nodes/pb787_attack_tail.mjs grades 0bd6's combat tail: `local_c < 4` on the ONE
counter the buy, the site defence, the facility pass, the garrison hold and the march write,
a dispatch spending one slot and a refusal spending none - and, since the ceiling gates a
loop that must actually fire, the engagement cell the sea branch of planOrder will accept.

Mutants:
  M-1-ceiling-three              ATTACK_TAIL_CAP back to 3             -> (a0) red
  M-2-refusal-spends             a refused dispatch decrements         -> (a3) red
  M-3-ceiling-removed            the `attackBudget <= 0` arm deleted   -> (a1) red
  M-4-aim-at-the-enemy-cell      engagementCell dropped                -> (a1) red
  M-5-own-cell-not-excluded      the "already on that cell" case kept  -> (a3) red
  M-6-sailing-hull-counted       `hasPath` skip deleted                -> (a4) red
  M-7-clock-gate-removed         the 0x157e gate forced open           -> (a9) red
  M-8-ceiling-five-off-by-one    the allowance granted one too many    -> (a1) red, on its COUNT
  M-9-clock-gate-half-ported     the clause read+named, not enforced  -> (a9) red

M-8 is the off-by-one at the point of use, not in the constant: the constant stays the exe's 4, so
(a0) is still satisfied, and the arm that reds is a count arm (five idle hulls with one action
already spent: four dispatched where 4 - local_c leaves three).

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree
is graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb787_attack_tail_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb787_attack_tail_mutants", env_prefix="PB787")

NODE = "pb787_attack_tail.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

MUTANTS = [
    # The ceiling is the exe's 4, one above the pass's three-action cap. At 3 the tail adds nothing
    # the rest of the pass would not have done, which is the whole card.
    (
        "M-1-ceiling-three", BOT,
        "export const ATTACK_TAIL_CAP = 4;",
        "export const ATTACK_TAIL_CAP = 3; // MUTANT M-1",
        "the tail's ceiling is 3, not the exe's 4",
    ),
    # The ceiling read one too high AT THE POINT OF USE: the constant stays 4, so (a0) still holds,
    # and the arm that reds is the count - five idle hulls with the buy already spent dispatch four
    # where `4 - local_c` leaves three.
    (
        "M-8-ceiling-five-off-by-one", BOT,
        "let attackBudget = Math.max(0, ATTACK_TAIL_CAP - spent);",
        "let attackBudget = Math.max(0, ATTACK_TAIL_CAP - spent + 1); // MUTANT M-8",
        "of five idle hulls, not the three",
    ),
    # `0x157e < 2000` (1224, 1228): with the gate forced open the tail dispatches under a round that
    # has not run out, which is the one thing the tripwire exists to refuse.
    (
        "M-7-clock-gate-removed", BOT,
        "  const clockOpen = roundClockOpen(match);",
        "  const clockOpen = true; // MUTANT M-7",
        "with 0x157e still above 2000",
    ),
    # `local_c = local_c + iVar4`: a routine that refuses returns 0 and costs no slot.
    (
        "M-2-refusal-spends", BOT,
        '      events.push(note(side, piece.id, (result && result.error) || "no route"));',
        '      events.push(note(side, piece.id, (result && result.error) || "no route"));\n'
        '      attackBudget -= 1; // MUTANT M-2',
        "a refused hull cost a slot",
    ),
    # The ceiling itself: without the arm the tail dispatches every idle hull and never names a full
    # tail, so the skip arm and the three-of-five count both go.
    (
        "M-3-ceiling-removed", BOT,
        "    if (attackBudget <= 0) {",
        "    if (false) { // MUTANT M-3",
        "the tail dispatched 5 of five idle hulls",
    ),
    # Aiming at the enemy's own cell is the defect this card found: the sea branch refuses it, so the
    # tail dispatches nothing at all.
    (
        "M-4-aim-at-the-enemy-cell", BOT,
        "    const target = engagementCell(match, piece, route, aim) || aim;",
        "    const target = aim; // MUTANT M-4",
        "the tail dispatched 0 of five idle hulls",
    ),
    # The hull's own cell is a refusal ("That piece is already on that cell"), never an engagement.
    (
        "M-5-own-cell-not-excluded", BOT,
        "    !(wrapX(cell.x) === own.x && Number(cell.y) === own.y) &&",
        "    true && // MUTANT M-5",
        "the refusal was not the occupancy one",
    ),
    # A hull already under way is not an attack this pass and does not touch the counter.
    (
        "M-6-sailing-hull-counted", BOT,
        '    if (piece.domain !== "sea") continue;\n    if (hasPath(piece)) continue;',
        '    if (piece.domain !== "sea") continue;\n    if (false) continue; // MUTANT M-6',
        "the tail re-ordered a hull already under way",
    ),
    # PM 15959 item 2: the gate ported on ONE half. 1224 is the SELECT (`select_combat_targets`),
    # 1228 the dispatch (`FUN_107e_1f38`); the port guards both with the one `if (!clockOpen) break;`.
    # So the half that can still dispatch is "the clause is READ and NAMED but not ENFORCED": the
    # bot_skip naming `0x157e < 2000` still fires, and four hulls go anyway. The other half - gate
    # the target select and leave the dispatch - is measured green and proves nothing: with the
    # refinement gated, `aim` falls back to the enemy's own cell, the sea branch refuses it, and the
    # tail dispatches zero either way (run of the two-edit variant, mutants-M9-green.stdout).
    (
        "M-9-clock-gate-half-ported", BOT,
        [
            ("    if (!clockOpen) break;",
             "    if (!clockOpen && false) break; // MUTANT M-9: the note fires, the refusal does not"),
        ],
        None,  # a list of (old, new) pairs carries its own replacements
        "0x157e still above 2000",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT)

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        # A mutant may edit more than one site: M-9 gates the select and not the dispatch, which are
        # two places in the tail. Then `old` is already a list of (old, new) pairs and `new` is None;
        # a plain (old, new) string pair is the one-edit case every other mutant uses.
        edits = old if isinstance(old, list) else [(old, new)]
        for o, n in edits:
            if text.count(o) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(o), rel))
                return 1
            text = text.replace(o, n)
        target.write_bytes(text.encode("utf-8"))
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
        print("\nlog " + str(LOG))
    print("\nPB787_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
