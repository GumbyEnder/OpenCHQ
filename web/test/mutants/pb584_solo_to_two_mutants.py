#!/usr/bin/env python3
"""PB-584 mutant battery - the Solo to Two-Player pin must be able to FAIL.

The clean tree runs green first. Then five mutations, each undoing one half of the card:

  M-1-mode-flip-removed   accept no longer sets room.mode = "human"        -> "the accept did not
                                                                              convert the room"
  M-2-seat-left-bot       the far seat keeps kind "bot" (the tick keeps driving
                          it, and the accepting page is never sent a seat
                          frame)                                           -> "the accepting seat got
                                                                              no room frame"
  M-3-bot-level-kept      match.opponentLevel survives the handover        -> "the bot's level
                                                                              survived the handover"
  M-4-board-re-opened     the accept opens a fresh board instead of
                          keeping the solo war's match                     -> "the handover changed
                                                                              the round"
  M-5-refusal-removed     the offer stops refusing a seat the computer
                          does not hold (PB-312 "no opponent")             -> "was accepted instead
                                                                              of refused"

Every mutation is restored byte-for-byte in a finally. The node runs with OPENCHQ_DATA already in
the environment; no server and no account database are touched.

Usage: python3 web/test/mutants/pb584_solo_to_two_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess

from _harness import battery

WT, LOG = battery("pb584_solo_to_two_mutants", env_prefix="PB584")

NODE = "pb584_solo_to_two.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"


def run_node():
    assert WT is not None
    proc = subprocess.run(
        ["node", RUNNER, ".", NODE], cwd=str(WT), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def arm_named(out, phrase):
    return ("ONE_CTX_FAIL" in out) and (phrase in out)


MODE_LINE = '    room.mode = "human";\n'
SEAT_LINE = '    room.seats[far] = { username, kind: "human" };\n'
LEVEL_LINE = '    if (Object.prototype.hasOwnProperty.call(room.match, "opponentLevel")) delete room.match.opponentLevel;\n'
SEAT_CHECK = '    if (!seat || seat.kind !== "bot") {\n'


def mutate(path, old, new, source):
    assert source.count(old) == 1, "the anchor moved; batter refuses to guess: " + old.strip()
    path.write_text(source.replace(old, new))


def main():
    rows = []
    rc, out = run_node()
    rows.append(("clean", "PASS", rc, out))
    if rc != 0:
        print("the clean tree is already red - the mutants prove nothing")
        print(out[-4000:])
        raise SystemExit(1)

    lobby = WT / LOBBY
    original = lobby.read_text()
    try:
        # M-1: the room never becomes a two-human room.
        mutate(lobby, MODE_LINE, "", original)
        rc, out = run_node()
        rows.append(("M-1-mode-flip-removed", "the accept did not convert the room", rc, out))
    finally:
        lobby.write_text(original)

    try:
        # M-2: the far seat still reads bot, so the tick keeps driving it.
        mutate(lobby, SEAT_LINE, '    room.seats[far] = { username, kind: "bot" };\n', original)
        rc, out = run_node()
        rows.append(("M-2-seat-left-bot", "the accepting seat got no room frame", rc, out))
    finally:
        lobby.write_text(original)

    try:
        # M-3: the driver is stopped by the seat kind, but the frame and stats still call it a bot war.
        mutate(lobby, LEVEL_LINE, "", original)
        rc, out = run_node()
        rows.append(("M-3-bot-level-kept", "the bot's level survived the handover", rc, out))
    finally:
        lobby.write_text(original)

    try:
        # M-4: the accept re-opens the era instead of carrying the solo war's board.
        mutate(
            lobby, SEAT_LINE,
            '    room.match = opened(room.era, sitesForMatch(room.era));\n'
            '    room.seats[far] = { username, kind: "human" };\n',
            original,
        )
        rc, out = run_node()
        rows.append(("M-4-board-re-opened", "the handover changed the round", rc, out))
    finally:
        lobby.write_text(original)

    try:
        # M-5: the offer no longer refuses a far seat the computer does not hold.
        mutate(lobby, SEAT_CHECK, "    if (!seat) {\n", original)
        rc, out = run_node()
        rows.append(("M-5-refusal-removed", "was accepted instead of refused", rc, out))
    finally:
        lobby.write_text(original)

    lines = []
    failed = 0
    for name, phrase, rc, out in rows:
        if name == "clean":
            ok = rc == 0
            verdict = "PASS" if ok else "FAIL(GREEN REQUIRED)"
        else:
            ok = rc != 0 and arm_named(out, phrase)
            verdict = "RED-AS-REQUIRED" if ok else "SURVIVED"
        if not ok:
            failed += 1
        lines.append("%-24s %-16s rc=%s  %s" % (name, verdict, rc, phrase))
    text = "\n".join(lines)
    print(text)
    if LOG:
        pathlib.Path(LOG).write_text(text + "\n\n" + "\n\n".join(
            "%s rc=%s\n%s" % (r[0], r[2], r[3][-4000:]) for r in rows))
    raise SystemExit(1 if failed else 0)


if __name__ == "__main__":
    main()
