#!/usr/bin/env python3
"""PB-693 mutant battery - each mutation must red the named token of the served combat leg.

Subject: web/test/nodes/pb693_combat_leg.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                  untouched tree: green, ONE_CTX_OK
  M-1-hit-off            applyDamage no longer writes the reduced strength, so the exchange
                         never lands                                          -> PB693-exchange
  M-2-beat-off           the beat is stretched to three rounds, so round 6 carries no second
                         exchange                                            -> PB693-beat
  M-3-amount-off         the shot event carries 0 as its amount, so the seat's sentence
                         names the wrong figure                               -> PB693-line
  M-4-noair-off          the no-air fixture is removed from the deal (match.openingPieces),
                         so the room carries PB-792's aircraft again and PB-788's red strike
                         walks into the graded round                          -> PB693-noair

Usage:  python3 web/test/mutants/pb693_combat_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb693_combat_mutants", env_prefix="PB693")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb693_combat_leg.mjs"
RUNNER = "web/test/run-one-node.mjs"
COMBAT = "web/server/combat.mjs"
MATCH = "web/server/match.mjs"
BOT = "web/server/bot.mjs"

HIT_HEAD = "  piece.strength = after;\n"
HIT_MUTANT = "  piece.strength = before; // MUTANT M-1: the hit never lands\n"

# PM 16085 item 4 follow-up: `return true` (every round) kills the pair before the leg's beat arm
# can speak, so it reds at PB693-exchange ("a member of the pair left the board at round 8") - a red
# by the wrong token. Stretching the beat by one models the other half of the cadence and leaves
# both pieces alive: round 5 is still quiet, and round 6 carries no second exchange, so the arm
# PB693-beat reds with its own sentence.
BEAT_HEAD = "  return Number(round) - last >= Number(shotEveryRounds);\n"
BEAT_MUTANT = "  return Number(round) - last >= Number(shotEveryRounds) + 1; // MUTANT M-2: the beat is three rounds\n"

AMOUNT_HEAD = "        amount: Number(Number(amount).toFixed(2)),\n"
AMOUNT_MUTANT = "        amount: 0, // MUTANT M-3: the event forgets the figure it dealt\n"

NOAIR_HEAD = '        if (options && options.noAir === true && String(row.kind) === "aircraft") continue;\n'
NOAIR_MUTANT = "        // MUTANT M-4: the no-air fixture is gone; the deal is the era's full roster\n"

# PM 16081 item A: the fixture's BUY side, mutated on its own so the room-half arm has a mutant of
# its own. With the deal still stripped, only PB-791's army-pass purchase can put a plane in the
# room - so a green run here means PB693-noair is grading the deal and not the room.
BUYSIDE_HEAD = "  if (isNoAirMatch(match)) {\n"
BUYSIDE_MUTANT = "  if (false && isNoAirMatch(match)) { // MUTANT M-5: the buy side of the fixture is gone\n"

MUTANTS = [
    ("M-1-hit-off", COMBAT, HIT_HEAD, HIT_MUTANT, "PB693-exchange"),
    ("M-2-beat-off", COMBAT, BEAT_HEAD, BEAT_MUTANT, "PB693-beat"),
    ("M-3-amount-off", COMBAT, AMOUNT_HEAD, AMOUNT_MUTANT, "PB693-line"),
    ("M-4-noair-off", MATCH, NOAIR_HEAD, NOAIR_MUTANT, "PB693-noair"),
    ("M-5-buyside-off", BOT, BUYSIDE_HEAD, BUYSIDE_MUTANT, "PB693-noair"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1200,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, marker in MUTANTS:
        target = ROOT_DIR / rel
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
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB693_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
