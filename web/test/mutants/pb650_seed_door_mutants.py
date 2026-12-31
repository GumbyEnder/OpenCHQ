#!/usr/bin/env python3
"""PB-650 mutant battery - the seed pin is the test door's, and only the door's.

`pb650_seed_door` grades four arms against a real lobby: the forced seed IS the room's seed and IS
capital_open's deal (a), the same seed deals twice (b), an ordinary account's supplied seed is
ignored (c), and a marked account on a host without OPENCHQ_DEBUG=1 is ignored too (d). This battery
takes the mechanism away in the three shapes that matter, one per gate:

  M-1-no-host-flag     pinnedSeed stops checking OPENCHQ_DEBUG
                       -> "the test door needs the host flag as well as the marked account"
  M-2-any-account      pinnedSeed stops checking users.is_test
                       -> "an ordinary lobby room does NOT take the supplied seed"
  M-3-seed-dropped     the gate is right but the seed never reaches startBot
                       -> "the room's own seed is the pinned seed"

PB-1084 re-anchor: PB-788 added fixtureNoAir(), which copies pinnedSeed's two gate lines
verbatim and grew the bot call a fixtureNoAir argument, so the bare gate lines matched
twice (STALE) and the bare bot call matched zero times (NOT FOUND x0). Each anchor below
now carries one line of function-unique context and aims at the pinnedSeed gate, not at
the fixtureNoAir copy: M-1 anchors on pinnedSeed's preceding requested-undefined line,
M-2 anchors on its following `const value` line, M-3 anchors on the call site that
consumes pinnedSeed's result. Product bytes untouched; this file is the whole diff.

Usage:  python3 web/test/mutants/pb650_seed_door_mutants.py [--worktree <path>] [--log <path>]
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb650_seed_door_mutants", env_prefix="PB650")

LOBBY = WT / "web/server/lobby.mjs"

# PB-1084: each anchor carries one line of pinnedSeed-unique context. The bare gate lines
# are copied verbatim by fixtureNoAir (PB-788), so only the lines surrounding pinnedSeed's
# own gates disambiguate the two doors. Verified count==1 in web/server/lobby.mjs at 566f078.
FLAG_CHECK = (
    '    if (requested === undefined || requested === null || String(requested) === "") '
    'return undefined;\n'
    '    if (String(process.env.OPENCHQ_DEBUG || "") !== "1") return undefined;\n'
)
NO_FLAG = (
    '    if (requested === undefined || requested === null || String(requested) === "") '
    'return undefined;\n'
    "    // MUTANT M-1: the host flag is not consulted\n"
)

ACCOUNT_CHECK = (
    "    if (testOf.get(username) !== true) return undefined;\n"
    "    const value = Number(requested);"
)
ANY_ACCOUNT = (
    "    // MUTANT M-2: any caller may pin a seed\n"
    "    const value = Number(requested);"
)

BOT_CALL = (
    '    if (op === "bot") return startBot(username, message.era, message.side, message.handicap, '
    "message.level, message.layout, pinnedSeed(username, message.seed), "
    "fixtureNoAir(username, message.noAir));"
)
BOT_CALL_NO_SEED = (
    '    if (op === "bot") return startBot(username, message.era, message.side, message.handicap, '
    "message.level, message.layout, undefined, "
    "fixtureNoAir(username, message.noAir));"
)

MUTANTS = [
    ("M-1-no-host-flag", FLAG_CHECK, NO_FLAG,
     "the test door needs the host flag as well as the marked account"),
    ("M-2-any-account", ACCOUNT_CHECK, ANY_ACCOUNT,
     "an ordinary lobby room does NOT take the supplied seed"),
    ("M-3-seed-dropped", BOT_CALL, BOT_CALL_NO_SEED,
     "the room's own seed is the pinned seed"),
]

NODE = "pb650_seed_door.mjs"


def run_node():
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", ".", NODE], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node()
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, old, new, needle in MUTANTS:
        original = LOBBY.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        LOBBY.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            LOBBY.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-40s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
