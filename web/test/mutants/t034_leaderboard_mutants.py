#!/usr/bin/env python3
"""T-034 step 5 mutant battery - break the ranked table, the bot table, the profile and the escape.

The subject is web/test/nodes/t034_leaderboard.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. The node's store arms are in-process; its empty-state arm spawns the real
server against a throwaway root, so the mutant is graded on the code path that serves the page.

Rows (the declared red set is the arm letter the node's first failing line names):

  clean                        the untouched tree: green, ONE_CTX_OK
  M-1-order-ascending          the rated table sorts worst rating first           -> (a)
  M-2-min-rated-zero           a player with no rated war is ranked               -> (a)
  M-3-fastest-all-results      the fastest win counts a fast loss                 -> (b)
  M-4-test-accounts-ranked     a test account appears on the rated table          -> (a)
  M-5-favourite-newest         the favourite era ignores the game count           -> (d)
  M-6-era-ignored              the era filter is dropped from the rated table     -> (c)
  M-7-handle-unescaped         a handle reaches the page unescaped                -> (f)

Usage:  python3 web/test/mutants/t034_leaderboard_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("t034_leaderboard_mutants", env_prefix="T034LB")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "t034_leaderboard.mjs"
RUNNER = "web/test/run-one-node.mjs"
RANKING = "web/server/ranking.mjs"
PAGES = "web/server/pages.mjs"

MUTANTS = [
    (
        "M-1-order-ascending", RANKING,
        "     ORDER BY ra.rating DESC, ra.wins DESC, u.username_key ASC`\n",
        "     ORDER BY ra.rating ASC, ra.wins DESC, u.username_key ASC` // MUTANT M-1\n",
        ["a"],
    ),
    (
        "M-2-min-rated-zero", RANKING,
        "export const MIN_RATED = 1;\n",
        "export const MIN_RATED = 0; // MUTANT M-2: a player with no rated war is ranked\n",
        ["a"],
    ),
    (
        "M-3-fastest-all-results", RANKING,
        "            MIN(CASE WHEN b.result = 'win' THEN b.rounds END) AS fastest\n",
        "            MIN(b.rounds) AS fastest -- MUTANT M-3: a fast loss is a fast win\n",
        ["b"],
    ),
    (
        "M-4-test-accounts-ranked", RANKING,
        "     WHERE COALESCE(u.is_test, 0) = 0 AND ra.rated >= ?\n",
        "     WHERE COALESCE(u.is_test, 0) >= 0 AND ra.rated >= ? -- MUTANT M-4: test accounts ranked\n",
        ["a"],
    ),
    (
        "M-5-favourite-newest", RANKING,
        "     ORDER BY games DESC, last DESC, era ASC\n",
        "     ORDER BY last DESC, games DESC, era ASC -- MUTANT M-5: newest, not most games\n",
        ["d"],
    ),
    (
        "M-6-era-ignored", RANKING,
        "  const start = ratingConfig().start;\n  const value = wantedEra(handle, era);\n",
        "  const start = ratingConfig().start;\n  const value = \"\"; // MUTANT M-6: the era filter is dropped\n",
        ["c"],
    ),
    (
        "M-7-handle-unescaped", PAGES,
        "  return String(value ?? \"\").replace(/[&<>\"']/g, (ch) => ESCAPES[ch]);\n",
        "  return String(value ?? \"\"); // MUTANT M-7: a handle reaches the page unescaped\n",
        ["f"],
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
    print("\nT034LB_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
