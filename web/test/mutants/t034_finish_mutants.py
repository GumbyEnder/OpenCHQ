#!/usr/bin/env python3
"""T-034 step 2 mutant battery - break the finish hook, the pair update and the boot reconcile.

The subject is web/test/nodes/t034_finish.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. That node needs no HTTP, so no server is started here; its restart arm boots
web/server/main.mjs itself.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-finish-seam-not-wired      the lobby's finish seam stops calling finishRating()
                                 -> (b) the lobby arm: a resigned war is recorded but not rated
  M-2-boot-reconcile-not-called  main.mjs stops calling reconcileRatings()
                                 -> (g) the real restart: the crash window's war is never rated
  M-3-no-rollback-mid-pair       the catch stops rolling back to the savepoint
                                 -> (d) a crash inside the pair leaves a rating moved
  M-4-bot-war-rated              ratedShape() stops refusing a non-human seat
                                 -> (e) a bot war is selected and rated
  M-5-refusal-not-recorded       the refusal writes no ledger row
                                 -> (f) the deleted account's war stays pending for ever
  M-6-reconcile-newest-first     the reconcile orders ended_at DESC
                                 -> (c) two pending wars are applied in the wrong order

Usage:  python3 web/test/mutants/t034_finish_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("t034_finish_mutants", env_prefix="T034")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "t034_finish.mjs"
RUNNER = "web/test/run-one-node.mjs"
FINISH = "web/server/ratingfinish.mjs"
LOBBY = "web/server/lobby.mjs"
MAIN = "web/server/main.mjs"

MUTANTS = [
    (
        "M-1-finish-seam-not-wired", LOBBY,
        "    if (room && room.id && room.match && room.match.over === true) finishRating(String(room.id));\n",
        "    // MUTANT M-1: the finish seam records the result but never rates the war\n",
        ["b"],
    ),
    (
        "M-2-boot-reconcile-not-called", MAIN,
        "  const reconciled = reconcileRatings(db);\n",
        "  const reconciled = { scanned: 0, applied: 0, refused: 0, failed: 0 }; // MUTANT M-2: never reconciled\n",
        ["g"],
    ),
    (
        "M-3-no-rollback-mid-pair", FINISH,
        "      handle.exec(\"ROLLBACK TO rating_finish\");\n",
        "      // MUTANT M-3: the savepoint is never rolled back\n",
        ["d"],
    ),
    (
        "M-4-bot-war-rated", FINISH,
        """  if (list.some((row) => String(row.opponent ?? "") !== "human")) {
    return { status: "unrated", reason: "a bot or no-opponent seat" };
  }
""",
        "  // MUTANT M-4: a bot or no-opponent seat is rated like a human\n",
        ["e"],
    ),
    (
        "M-5-refusal-not-recorded", FINISH,
        """    ).run(id, shape.era === null || shape.era === undefined ? null : String(shape.era),
      shape.endedAt ?? at, shape.winner, at);
    handle.exec("RELEASE rating_refuse");
""",
        """    ).run(id, shape.era === null || shape.era === undefined ? null : String(shape.era),
      shape.endedAt ?? at, shape.winner, at);
    handle.exec("RELEASE rating_refuse");
    handle.prepare("DELETE FROM rating_ledger WHERE match_id = ?").run(id); // MUTANT M-5: the refusal is dropped
""",
        ["f"],
    ),
    (
        "M-6-reconcile-newest-first", FINISH,
        "      ORDER BY ended_at ASC`\n",
        "      ORDER BY ended_at DESC /* MUTANT M-6: newest first */`\n",
        ["c"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR), env=dict(__import__("os").environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    """The node throws on its first false assertion, so ONE_CTX_FAIL carries exactly one arm."""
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
    print("\nT034_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
