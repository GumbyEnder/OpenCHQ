#!/usr/bin/env python3
"""PB-871 mutant battery - the war-status guard's five rules, one removed at a time.

pb871_war_status.mjs grades the war-status rules of Manual p.31/p.32: the mandatory-window gate
on Begin Hostilities, the either-side press, the cease fire as a PROPOSAL (consent in, consent
out), the bot's answer rule on a tie, and the resignation's winner. This battery takes each away
and requires the arm that owns it to go red, on the node runner the suite uses
(web/test/run-one-node.mjs - a single node file run directly is a no-op).

  M-1-proposal-ends-the-war      late.mjs: the ceasefire tool ends the match the moment it is
                                 proposed, no answer needed
                                 -> "B1 the proposal ended the match without an answer"
  M-2-window-gate-removed        peace.mjs: the `left > 0` refusal is gone, so begin hostilities
                                 is legal during mandatory peace (the ticket's own example)
                                 -> "A1 begin hostilities must be refused while the mandatory
                                    window holds units"
  M-3-tie-credited-as-fewer      bot.mjs: the accept rule's strict `<` becomes `<=`, so the bot
                                 accepts a tie
                                 -> "C2 on a tie the bot declines"
  M-4-accept-never-enters-peace  late.mjs: the acceptance's enterPeace is replaced by an inert
                                 object, so the truce enters no peace
                                 -> "B2 the acceptance did not enter the peace"
  M-5-resign-credits-the-resigner lobby.mjs: resignOp names the resigning side as the winner
                                 instead of the opponent (the ticket's own example)
                                 -> "D1 the resignation credits the OPPONENT"

The clean tree is graded first (M0, must be green). Every mutant's restore is proven by md5: the
touched files' digests before the edit and after the restore must match, no MUTANT marker may
survive, and the worktree must come back clean.

Usage:  python3 web/test/mutants/pb871_war_status_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb871_war_status_mutants", env_prefix="PB871")

PEACE_MJS = WT / "web/server/peace.mjs"
LATE_MJS = WT / "web/server/late.mjs"
BOT_MJS = WT / "web/server/bot.mjs"
LOBBY_MJS = WT / "web/server/lobby.mjs"
TOUCHED = (PEACE_MJS, LATE_MJS, BOT_MJS, LOBBY_MJS)


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


# web/server/peace.mjs anchor (unique): the mandatory-window refusal gate.
WINDOW_OLD = "  if (left > 0) {"
WINDOW_NEW = "  if (false && left > 0) { // MUTANT M-2: the window no longer refuses the press"

# web/server/late.mjs anchors (each unique).
PROPOSAL_OLD = '    events.push({ type: "ceasefire_proposed", side, round, note: CEASEFIRE_PROPOSED_NOTE });'
PROPOSAL_NEW = ('    match.over = true; match.winner = side === "blue" ? "red" : "blue"; '
                'events.push({ type: "ceasefire_proposed", side, round, note: CEASEFIRE_PROPOSED_NOTE });'
                ' // MUTANT M-1: the proposal ends the war without an answer')
ENTER_PEACE_OLD = "  const peace = enterPeace(match, read.by, round);"
ENTER_PEACE_NEW = ('  const peace = { active: false, since: round, units: 0, tickedAt: 0,'
                   ' by: read.by, brokenBy: null }; // MUTANT M-4: the acceptance never enters the peace')

# web/server/bot.mjs anchor (unique): the strict "fewer" in the accept rule.
TIE_OLD = "  return citiesHeld(match, side) < citiesHeld(match, by);"
TIE_NEW = "  return citiesHeld(match, side) <= citiesHeld(match, by); // MUTANT M-3: the tie is credited as fewer"

# web/server/lobby.mjs anchor (unique): the resignation's winner line.
RESIGN_OLD = "    room.match.winner = other;"
RESIGN_NEW = "    room.match.winner = mine; // MUTANT M-5: the resignation credits the resigning side"

MUTANTS = [
    ("M-1-proposal-ends-the-war", [(LATE_MJS, PROPOSAL_OLD, PROPOSAL_NEW)],
     "B1 the proposal ended the match without an answer"),
    ("M-2-window-gate-removed", [(PEACE_MJS, WINDOW_OLD, WINDOW_NEW)],
     "A1 begin hostilities must be refused while the mandatory window holds units"),
    ("M-3-tie-credited-as-fewer", [(BOT_MJS, TIE_OLD, TIE_NEW)],
     "C2 on a tie the bot declines"),
    ("M-4-accept-never-enters-peace", [(LATE_MJS, ENTER_PEACE_OLD, ENTER_PEACE_NEW)],
     "B2 the acceptance did not enter the peace"),
    ("M-5-resign-credits-the-resigner", [(LOBBY_MJS, RESIGN_OLD, RESIGN_NEW)],
     "D1 the resignation credits the OPPONENT"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3", "MUTANT M-4", "MUTANT M-5")

NODE = "pb871_war_status.mjs"


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    digests = {path: md5(path) for path in TOUCHED}

    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")

    for name, edits, needle in MUTANTS:
        originals = {}
        texts = {}
        missing = None
        for path, old, new in edits:
            if path not in originals:
                originals[path] = path.read_bytes()
                texts[path] = originals[path].decode("utf-8")
            if texts[path].count(old) != 1:
                missing = (old, texts[path].count(old))
                break
            texts[path] = texts[path].replace(old, new)
        if missing:
            rows.append((name, "FAIL(NOT FOUND x%d: %s)" % (missing[1], missing[0][:40]), None, ""))
            continue
        for path in originals:
            path.write_bytes(texts[path].encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            for path, original in originals.items():
                path.write_bytes(original)
        restored = all(md5(path) == digests[path] for path in originals)
        ok = rc != 0 and needle in out and restored
        verdict = "PASS(red: %s; md5 restored)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else
            "restore not byte-identical" if not restored else
            "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for path in TOUCHED:
        text = path.read_text(encoding="utf-8", errors="replace")
        for marker in MARKERS:
            if marker in text:
                rows.append((path.name + ":markers", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

    for path in TOUCHED:
        if md5(path) != digests[path]:
            rows.append(("M-final-md5", "FAIL(%s drifted: %s -> %s)" % (path.name, digests[path], md5(path)), None, ""))
    status = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                            stdout=subprocess.PIPE, text=True, timeout=30).stdout.strip()
    if status:
        rows.append(("M-clean-worktree", "FAIL(dirty: %s)" % status.splitlines()[0], None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"ONE_CTX_FAIL.*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    for path in TOUCHED:
        print("md5 %-12s %s" % (path.name, digests[path]))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())