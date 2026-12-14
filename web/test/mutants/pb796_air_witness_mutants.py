#!/usr/bin/env python3
"""PB-796 mutant battery - the bot air witness.

web/test/nodes/pb796_air_witness.mjs grades the three seams frodo 16126 item 5 shaped: the `bot_air`
witness airDispatch emits at each ACCEPT site, the `airLine` string builder, and the lobby's
`console.log(airLine(` call (a source anchor, so "the log call removed" reds by the node's own
sentence).

Mutants:
  M-1-log-call-removed        lobby's console.log(airLine( call removed        -> (a6) red
  M-2-launch-witness-dropped  the launch-accept bot_air push deleted           -> (a1) red
  M-3-strike-witness-dropped  the strike-accept bot_air push deleted           -> (a2) red
  M-4-launch-from-after-call  launch `from` read AFTER transferPlane (the trap) -> (a1) red

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first; each mutant is restored byte-for-byte.

Usage:  python3 web/test/mutants/pb796_air_witness_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import subprocess

from _harness import battery

WT, LOG = battery("pb796_air_witness_mutants", env_prefix="PB796")
LOG_PATH = pathlib.Path(LOG)

NODE = "pb796_air_witness.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"
LOBBY = "web/server/lobby.mjs"

MUTANTS = [
    (
        "M-1-log-call-removed", LOBBY,
        "              console.log(airLine(room.id, Number(room.match.round) + 1, event));",
        "              void airLine(room.id, Number(room.match.round) + 1, event); // MUTANT M-1",
        "the lobby no longer holds the console.log(airLine(",
    ),
    (
        "M-2-launch-witness-dropped", BOT,
        '      events.push({ type: "bot_air", side, pieceId: plane.id, verb: "transfer", from, to: { x: Number(best.site.x), y: Number(best.site.y) } });',
        "      // MUTANT M-2: launch witness removed",
        "the launch arm emitted 0 bot_air witnesses",
    ),
    (
        "M-3-strike-witness-dropped", BOT,
        '      events.push({ type: "bot_air", side, pieceId: plane.id, verb: "strike", from: origin, to: { x: Number(unit.x), y: Number(unit.y) } });',
        "      // MUTANT M-3: strike witness removed",
        "the strike arm emitted 0 bot_air witnesses",
    ),
    (
        "M-4-launch-from-after-call", BOT,
        "from, to: { x: Number(best.site.x), y: Number(best.site.y) } });",
        "from: { x: Number(plane.x), y: Number(plane.y) }, to: { x: Number(best.site.x), y: Number(best.site.y) } }); // MUTANT M-4",
        "not the berth 100,100 read before the call",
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
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        text = text.replace(old, new)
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
        print("%-*s  %-34s  rc=%s" % (width, name, verdict, rc))

    red = [row for row in rows[1:] if row[1].startswith("PASS(red")]
    ok = rows and rows[0][1] == "PASS" and len(red) == len(rows) - 1
    text = "\n".join(logs) + "\n----\n" + "\n".join("%s %s rc=%s" % r for r in rows) + "\n"
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        LOG_PATH.write_text(text, encoding="utf-8")
        print("log=%s" % LOG_PATH)
    except OSError as err:
        print("log write failed: %s" % err)
    print("PB796_MUTANTS %s" % ("OK" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
