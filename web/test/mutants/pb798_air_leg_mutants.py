#!/usr/bin/env python3
"""PB-798 mutant battery - the LIVE leg's air witness.

`tests/e2e/pb788-air-live.mjs` grades exactly one surface: the service-log line the bot's air arm
prints when it ACCEPTS an order (`bot <room> rN air <strike|transfer> <planeId> from x,y to x,y`),
read out of the server's own teed stdout (`tools/pinned-leg.mjs --server-log`) and filtered on the
leg's own room id.

This battery runs the leg through `tools/pinned-leg.mjs` against a real loopback server and grades
its verdict word:

  CLEAN  (not a mutant)          the tree as it stands                       -> PB788_AIR_LIVE_OK
  M-1-air-tail-cut               bot.mjs: both air dispatch sites cut          -> PB788_AIR_LIVE_RED, by name
  M-2-room-id-spoofed            lobby.mjs prints airLine("mutant-other-room")-> PB788_AIR_LIVE_RED, by name

"red by name" means: the run exits non-zero, the output carries the verdict word AND the failed
arm's own sentence ("the RED bot flew — an airLine in the server's own log for this room"). A crash
is not a red: with no verdict line the arm fails as CRASH. The clean tree is graded first and every
mutant is restored byte-for-byte (md5 checked).

M-1 is the cut the card asks for: no bot_air, no airLine call, so the leg must say RED rather than
throw. PB-887: the live bot has two air dispatch sites (the loop ask and the tail ask), so the cut
applies to both - either alone leaves the other flying and the witness green (measured).
M-2 is the correlation proof: the same line, for a room that is not this leg's, must NOT be
accepted - the room id in the line is the only thing tying a flight to this watch.

Usage:  python3 web/test/mutants/pb798_air_leg_mutants.py [--worktree <path>] [--log <path>]
"""

import hashlib
import os
import pathlib
import re
import shutil
import subprocess
import tempfile

from _harness import battery

WT, LOG = battery("pb798_air_leg_mutants", env_prefix="PB798")
LOG_PATH = pathlib.Path(LOG) if LOG else None

BOT = "web/server/bot.mjs"
LOBBY = "web/server/lobby.mjs"
LEG = "tests/e2e/pb788-air-live.mjs"

DEADLINE_S = 150
ARM_TIMEOUT_S = 420

VERDICT_OK = "PB788_AIR_LIVE_OK"
VERDICT_RED = "PB788_AIR_LIVE_RED"
WITNESS_ARM = "the RED bot flew — an airLine in the server's own log for this room"

MUTANTS = [
    (
        # PB-887 re-anchor: the live bot has TWO air dispatch sites - the loop ask (:2697,
        # airDispatch) and the tail ask (:2736, airTailDispatch). Cutting either one alone leaves
        # the other flying, so the leg's witness stays green (measured: A-loop-cut and B-tail-cut
        # both PB788_AIR_LIVE_OK). The mutation cuts both - the same intent as the old single-site
        # "air tail cut" (no bot_air, no airLine call), and the same named arm. Measured red:
        # PB788_AIR_LIVE_RED with the witness sentence. The entry is a list of (old, new) pairs so
        # both sites are mutated in one mutant; M-2 is the same shape with one pair.
        "M-1-air-tail-cut", BOT,
        [
            ("    const airActions = airDispatch(match, side, events);\n",
             "    const airActions = 0; // MUTANT M-1: the air tail cut\n"),
            ("    const tailActions = airTailDispatch(match, side, events);\n",
             "    const tailActions = 0; // MUTANT M-1: the air tail cut\n"),
        ],
    ),
    (
        "M-2-room-id-spoofed", LOBBY,
        [("              console.log(airLine(room.id, Number(room.match.round) + 1, event));",
          '              console.log(airLine("mutant-other-room", Number(room.match.round) + 1, event)); // MUTANT M-2')],
    ),
]


def md5(text):
    return hashlib.md5(text.encode("utf-8")).hexdigest()


def run_leg(tag):
    """One live leg through the pinned harness, in a throwaway data dir and log."""
    work = pathlib.Path(tempfile.mkdtemp(prefix="pb798-mut-" + tag + "-"))
    try:
        cmd = [
            "node", "tools/pinned-leg.mjs", "--port", "auto",
            "--data", str(work / "data"), "--server-log", str(work / "server.log"),
            "--", "node", LEG, "--deadline=%d" % DEADLINE_S, "--rounds=60",
            "--out", str(work / "out"),
        ]
        proc = subprocess.run(
            cmd, cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
            timeout=ARM_TIMEOUT_S,
        )
        return proc.returncode, proc.stdout, work
    finally:
        pass


def verdict_of(out):
    hit = re.search(r"^(PB788_AIR_LIVE_[A-Z]+) —", out, re.M)
    return hit.group(1) if hit else None


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT, flush=True)

    # ---- clean tree: the leg must be GREEN, or no mutant means anything ---------------------------
    rc, out, work = run_leg("clean")
    v = verdict_of(out)
    green = rc == 0 and v == VERDICT_OK and ("PASS " + WITNESS_ARM) in out
    rows.append(("CLEAN", "PASS" if green else "FAIL(GREEN REQUIRED)", rc, v))
    logs.append(("clean", out))
    print("CLEAN rc=%s verdict=%s" % (rc, v), flush=True)
    shutil.rmtree(work, ignore_errors=True)
    if not green:
        for name, text in logs:
            print("---- %s ----\n%s" % (name, text[-4000:]))
        print("FAIL pb798_air_leg_mutants :: the clean tree is not green, mutants are not graded")
        return 1

    # ---- mutants: each must be RED BY NAME -------------------------------------------------------
    for name, rel, edits in MUTANTS:
        target = WT / rel
        original = target.read_text(encoding="utf-8")
        before = md5(original)
        mutated = original
        anchor_missing = False
        for old, new in edits:
            if old not in mutated:
                anchor_missing = True
                break
            mutated = mutated.replace(old, new, 1)
        if anchor_missing:
            rows.append((name, "FAIL(ANCHOR MISSING)", None, None))
            print("%s: anchor not found in %s" % (name, rel), flush=True)
            continue
        target.write_text(mutated, encoding="utf-8")
        try:
            rc, out, work = run_leg(name)
        finally:
            target.write_text(original, encoding="utf-8")
            restored = md5(target.read_text(encoding="utf-8"))
        v = verdict_of(out)
        by_name = rc != 0 and v == VERDICT_RED and ("FAIL " + WITNESS_ARM) in out
        crash = v is None
        verdict = "PASS" if by_name else ("FAIL(CRASH, NOT RED)" if crash else "FAIL(NOT RED BY NAME)")
        rows.append((name, verdict, rc, v))
        logs.append((name, out))
        print("%s rc=%s verdict=%s restored=%s" % (name, rc, v, restored == before), flush=True)
        shutil.rmtree(work, ignore_errors=True)

    # ---- the battery's own line ------------------------------------------------------------------
    bad = [r for r in rows if r[1] != "PASS"]
    summary = " ".join("%s=%s" % (r[0], r[1]) for r in rows)
    print("PB798_AIR_LEG_MUTANTS %s — %d arms, %d failed" % ("OK" if not bad else "FAIL", len(rows), len(bad)))
    print(summary)
    if LOG_PATH:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("w", encoding="utf-8") as fh:
            fh.write(summary + "\n")
            for name, text in logs:
                fh.write("\n==== %s ====\n%s\n" % (name, text))
    if bad:
        for name, text in logs:
            print("---- %s ----\n%s" % (name, text[-4000:] if name != "clean" else text[-1500:]))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
