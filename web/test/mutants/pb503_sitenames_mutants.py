#!/usr/bin/env python3
"""PB-503 mutant battery - the concealed board's names and its grid.

Subject: web/test/nodes/pb503_sitenames.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (the declared red set is the arm label the node's first failing line names, frodo 12368 s2):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-drop-washington            the shipped table loses id 62 Washington           -> (b)
  M-2-rename-orland              the exe's "Orland" is normalised to "Orlando"     -> (b)
  M-3-bundled-city-cell          baseCells keeps a painted city cell               -> (a)

The fixture is the hash-pinned byte range 0x36CB0..0x36EE9 of CHQ_unpacked.EXE, so M-1 and M-2
red against the binary, not against world.json (which is a copy and would happily agree).

Usage:  python3 web/test/mutants/pb503_sitenames_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb503_sitenames_mutants", env_prefix="PB503SN")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb503_sitenames.mjs"
RUNNER = "web/test/run-one-node.mjs"
NAMES = "web/server/sitenames.mjs"
BOARD = "web/server/board.mjs"

MUTANTS = [
    (
        "M-1-drop-washington", NAMES,
        '"Sydney", "Washington",\n  "Moscow",\n',
        '"Sydney",\n  "Moscow",\n',
        ["b"],
    ),
    (
        "M-2-rename-orland", NAMES,
        '"Archangel", "Reykjavik", "Orland",',
        '"Archangel", "Reykjavik", "Orlando", // MUTANT M-2: the exe\'s spelling normalised\n',
        ["b"],
    ),
    (
        "M-3-bundled-city-cell", BOARD,
        "    return cells;\n  } catch {\n    return null;\n  }\n}\n\nfunction unbundle(world) {",
        "    cells[0] = 6; // MUTANT M-3: the bare grid keeps one painted city cell\n"
        "    return cells;\n  } catch {\n    return null;\n  }\n}\n\nfunction unbundle(world) {",
        ["a"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb503:\s+\(([^)]+)\)", out)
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
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB503SN_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
