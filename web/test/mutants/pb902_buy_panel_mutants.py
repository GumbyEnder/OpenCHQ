#!/usr/bin/env python3
"""PB-902 mutant battery - one mutant per buy-door refusal, four arms, four defects.

Each mutant restores a defect in ONE refusal and the pin's own arm must notice it:

  M-1-claim-check     buyOp stops comparing the claimed side with the held side
  M-2-no-match-gate   buyOp stops refusing a buy from a username in no room
  M-3-unit-table      economy.buy stops refusing a kind the unit table does not know
  M-4-nuke-gate       economy.buy stops refusing a nuke at the kind table

Usage:  python3 pb902_buy_panel_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb902_buy_panel_mutants", env_prefix="PB902")
LOBBY = WT / "web/server/lobby.mjs"
ECONOMY = WT / "web/server/economy.mjs"
PIN = "web/test/nodes/_only.mjs"

# The buyOp head is the one unique anchor for both lobby mutants: the signature line exists once,
# so the block below it cannot collide with the twin gates in routeFor and the other ops.
BUYOP_HEAD = """  function buyOp(username, message) {
    const roomId = seatOf.get(username);
    const room = roomId ? rooms.get(roomId) : null;
"""

# (name, file, old, new, the arm text the red must carry)
MUTANTS = [
    ("M-1-claim-check", LOBBY,
     BUYOP_HEAD + """    if (!room || !room.match) return { error: "You are not in a match." };
    const mine = seatUsername(room, username);
    if (!mine) return { error: "You do not hold a seat in this match." };
    const claimed = message.side === undefined || message.side === null ? mine : String(message.side);
    if (claimed !== mine) {""",
     BUYOP_HEAD + """    if (!room || !room.match) return { error: "You are not in a match." };
    const mine = seatUsername(room, username);
    if (!mine) return { error: "You do not hold a seat in this match." };
    const claimed = message.side === undefined || message.side === null ? mine : String(message.side);
    if (false) { // MUTANT M-1: the claimed side is never compared with the held side""",
     "p902-impersonation"),
    ("M-2-no-match-gate", LOBBY,
     BUYOP_HEAD + """    if (!room || !room.match) return { error: "You are not in a match." };""",
     BUYOP_HEAD + """    if (false) return { error: "You are not in a match." }; // MUTANT M-2: the no-room gate never fires""",
     "p902-no-match"),
    ("M-3-unit-table", ECONOMY,
     '  if (!domain) return { error: `No such unit: ${unitKind || "(none)"}.` };',
     '  if (false) return { error: `No such unit: ${unitKind || "(none)"}.` }; // MUTANT M-3: the unit table never refuses',
     "p902-unknown-kind"),
    ("M-4-nuke-gate", ECONOMY,
     '  if (REFUSED_KINDS.has(unitKind)) return { error: REFUSED_NUKE };',
     '  if (false) return { error: REFUSED_NUKE }; // MUTANT M-4: the nuke gate never fires',
     "p902-nuke-refused"),
]


def run_pin():
    env = dict(os.environ)
    env["OPENCHQ_WEB_DATA"] = tempfile.mkdtemp(prefix="pb902-mut-")
    proc = subprocess.run(
        ["node", PIN, "pb902_buy_panel_guards.mjs"], cwd=str(WT), env=env,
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