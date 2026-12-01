#!/usr/bin/env python3
"""T-034 step 4 mutant battery - break the totals, the bot record and the abandon path.

The subject is web/test/nodes/t034_stats.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP is needed; the node drives the lobby and the writers in-process.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                        the untouched tree: green, ONE_CTX_OK
  M-1-capture-wrong-side       a capture credits the other seat                -> (a)
  M-2-attrition-credits        a loss with no attacker credits somebody        -> (a)
  M-3-bot-result-inverted      a lost bot war is stored as a win               -> (b)
  M-4-abandon-not-recorded     leaving a live bot war writes nothing           -> (f)
  M-5-zero-row-for-filmless    a match with no frames writes zero rows         -> (e)
  M-6-one-seat-only            only blue's totals are written                  -> (d)

Usage:  python3 web/test/mutants/t034_stats_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("t034_stats_mutants", env_prefix="T034STATS")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "t034_stats.mjs"
RUNNER = "web/test/run-one-node.mjs"
STATS = "web/server/stats.mjs"
LOBBY = "web/server/lobby.mjs"

MUTANTS = [
    (
        "M-1-capture-wrong-side", STATS,
        "      if (event.side === \"blue\" || event.side === \"red\") out[event.side].cities += 1;\n",
        "      if (event.side === \"blue\" || event.side === \"red\") out[event.side === \"blue\" ? \"red\" : \"blue\"].cities += 1; // MUTANT M-1\n",
        ["a"],
    ),
    (
        "M-2-attrition-credits", STATS,
        "    if (String(event.by || \"\") !== \"attrition\") out[loser === \"blue\" ? \"red\" : \"blue\"].killed += 1;\n",
        "    out[loser === \"blue\" ? \"red\" : \"blue\"].killed += 1; // MUTANT M-2: attrition credits the other seat\n",
        ["a"],
    ),
    (
        "M-3-bot-result-inverted", STATS,
        "  const result = room.match.winner === side ? \"win\" : \"loss\";\n",
        "  const result = room.match.winner === side ? \"loss\" : \"win\"; // MUTANT M-3\n",
        ["b"],
    ),
    (
        "M-4-abandon-not-recorded", LOBBY,
        "    if (liveWar(room)) {\n",
        "    if (false && liveWar(room)) { // MUTANT M-4: walking out of a bot war writes nothing\n",
        ["f"],
    ),
    (
        "M-5-zero-row-for-filmless", STATS,
        "  if (!frames.length) return { rows: 0, reason: \"no frames: the totals are unknown, and a zero would be a claim\" };\n",
        "  // MUTANT M-5: a filmless match is written as zeros\n",
        ["e"],
    ),
    (
        "M-6-one-seat-only", STATS,
        "  for (const side of SIDES) {\n    const seat = room.seats ? room.seats[side] : null;\n    if (!seat || seat.kind !== \"human\") continue;\n    const id = accountId(seat.username);\n",
        "  for (const side of [\"blue\"]) { // MUTANT M-6: only one seat's totals\n    const seat = room.seats ? room.seats[side] : null;\n    if (!seat || seat.kind !== \"human\") continue;\n    const id = accountId(seat.username);\n",
        ["d"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(__import__("os").environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+\(([a-z])\)", out)
    return [hit.group(1)] if hit else []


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

    for name, rel, old, new, arms_wanted in MUTANTS:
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
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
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
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nT034STATS_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
