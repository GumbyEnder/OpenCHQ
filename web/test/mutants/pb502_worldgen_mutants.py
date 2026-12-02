#!/usr/bin/env python3
"""PB-502 mutant battery - break the generated concealed board.

Subject: web/test/nodes/pb502_worldgen.mjs, driven through web/test/run-one-node.mjs in the worktree
under test. No HTTP.

Rows (the declared red set is the arm label the node's first failing line names; frodo 12314 s6):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-no-generator               the 9999 board falls back to the asset list/owners     -> (b)
  M-2-capital-owner-left-over    the generator hands Blue's capital to region seeding   -> (b)
  M-3-capital-set-rolled         the set falls back to capitals.mjs's roll              -> (c)
  M-4-same-seed-new-board        the generator's stream mixes in the clock              -> (e)
  M-5-two-seeds-one-board        the generator's stream is the era constant             -> (e)
  M-6-neutral-known-bits         every neutral opens with 0x18 known bits               -> (h1)
  M-7-roster-not-emptied         9999 keeps the archive opening roster                   -> (d)
  M-8-neutral-rows-on-wire       the pre-PB-502 site predicate ships neutral rows       -> (h2)

Usage:  python3 web/test/mutants/pb502_worldgen_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb502_worldgen_mutants", env_prefix="PB502WG")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb502_worldgen.mjs"
RUNNER = "web/test/run-one-node.mjs"
WORLDGEN = "web/server/worldgen.mjs"
MATCH = "web/server/match.mjs"
ECONOMY = "web/server/economy.mjs"
VIEW = "web/server/view.mjs"

MUTANTS = [
    # M-1 as frodo worded it ("seedOwners-from-region") is NOT observable on this board: 054c's sites
    # carry no region/country word, so regionOf() returns null and region seeding binds nothing. The
    # observable fallback is the one the port actually had: no generated board at all, owners from the
    # asset list. That reds (b) with its own owner set, which is the arm the card declares.
    (
        "M-1-no-generator", MATCH,
        "  const generated = isConcealedEra(year) ? generateWorld(seed, options.board) : null;\n",
        "  const generated = null; // MUTANT M-1: no generator - the asset-list board and its owners return\n",
        ["b"],
    ),
    (
        "M-2-capital-owner-left-over", WORLDGEN,
        '    blue.owner = "blue";\n',
        '    blue.owner = null; // MUTANT M-2: the capital\'s owner is left to region seeding\n',
        ["b"],
    ),
    (
        "M-3-capital-set-rolled", MATCH,
        '  const openingCapitalSet = generated && generated.capitals.length\n',
        '  const openingCapitalSet = false && generated && generated.capitals.length // MUTANT M-3\n',
        ["c"],
    ),
    (
        "M-4-same-seed-new-board", WORLDGEN,
        '  const random = mulberry32(seedOf(seed));\n',
        '  const random = mulberry32((seedOf(seed) ^ (Date.now() & 0xffff)) >>> 0); // MUTANT M-4\n',
        ["e"],
    ),
    (
        "M-5-two-seeds-one-board", WORLDGEN,
        '  const random = mulberry32(seedOf(seed));\n',
        '  const random = mulberry32(seedOf("9999")); // MUTANT M-5: the board ignores the seed\n',
        ["e"],
    ),
    (
        "M-6-neutral-known-bits", WORLDGEN,
        "    known: 0,\n",
        "    known: 0x18, // MUTANT M-6: neutrals ship both known bits\n",
        ["h1"],
    ),
    (
        "M-7-roster-not-emptied", MATCH,
        '  if (year === "9999") return [];\n',
        '  if (false && year === "9999") return []; // MUTANT M-7: the concealed roster is not emptied\n',
        ["d"],
    ),
    (
        "M-8-neutral-rows-on-wire", VIEW,
        "      if (site.owner === side) return true;\n      return siteKnownTo(site, side);\n",
        "      if (site.owner === side) return true;\n"
        "      return site.owner !== enemySide; // MUTANT M-8: the pre-PB-502 predicate\n",
        ["h2"],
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
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb502:\s+\(([^)]+)\)", out)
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
    print("\nPB502WG_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
