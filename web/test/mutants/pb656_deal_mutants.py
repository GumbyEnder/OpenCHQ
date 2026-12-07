#!/usr/bin/env python3
"""PB-656 mutant battery - the 2023 deal's own claims, broken one at a time.

Subject: web/test/nodes/pb656_deal.mjs, driven through web/test/run-one-node.mjs in the worktree
under test. No HTTP.

Rows (each mutant must red EXACTLY the arm its card clause names):

  clean                          the untouched tree: green, ONE_CTX_OK
  M-1-facility-quota-dropped     config/game.json's 2023 facilities: 6 -> 0. The deal then hands
                                 each seat 0 facilities, so (a) composition and (c) In both move;
                                 (a) fails first.                       -> (a)
  M-2-deal-not-applied           economy.seedOwners stops calling the deal, so 2023 falls back to
                                 the country table (blue 12 cities / 3 facilities, red 6 / 5)  -> (a)
  M-3-deal-ignores-the-seed      rollOpeningDeal salts its stream with a constant, so every seed
                                 deals the same board: same seed still identical, different seeds
                                 no longer differ                                          -> (b)
  M-4-class-from-the-painted-dock dealPools goes back to the first cut's key (a dock = coastal),
                                 so a type-3 record with a dock is dealt as coastal and the class
                                 pin / composition both move. This is PM 14229 §2(i) broken one
                                 way: the kind code is the rule, the dock is terrain.   -> (a)

M-1 is the mutant the card names (14220 §2(d): "a mutant that drops the facility quota reds (b) or
(c)" - it reds (a) first, which is the composition claim (b) rests on).

Usage:  python3 web/test/mutants/pb656_deal_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb656_deal_mutants", env_prefix="PB656DEAL")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb656_deal.mjs"
RUNNER = "web/test/run-one-node.mjs"
CONFIG = "config/game.json"
DEAL = "web/server/deal.mjs"
ECONOMY = "web/server/economy.mjs"

MUTANTS = [
    (
        "M-1-facility-quota-dropped", CONFIG,
        '      "facilities": 6\n',
        '      "facilities": 0\n',
        ["a"],
    ),
    (
        "M-2-deal-not-applied", ECONOMY,
        "  const deal = applyOpeningDeal(match);\n",
        "  const deal = null; // MUTANT M-2: the 2023 deal is never applied\n",
        ["a"],
    ),
    (
        "M-3-deal-ignores-the-seed", DEAL,
        '  const random = mulberry32(seedOf(DEAL_SALT + String(seed)));\n',
        '  const random = mulberry32(seedOf(DEAL_SALT)); // MUTANT M-3: the stream ignores the match seed\n',
        ["b"],
    ),
    (
        "M-4-class-from-the-painted-dock", DEAL,
        "    if (type === 5) facilities.push(site);\n"
        "    else if (type === 4) coastal.push(site);\n"
        "    else if (type === 3) inland.push(site);\n",
        "    // MUTANT M-4: coastal/inland from the painted dock, not the record kind code\n"
        "    if (type === 5) { facilities.push(site); continue; }\n"
        "    if (type !== 3 && type !== 4) continue;\n"
        "    if (dockPorts(sites).has(String(site.id))) coastal.push(site);\n"
        "    else inland.push(site);\n",
        ["a"],
    ),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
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

    bad = [row for row in rows if not row[1].startswith("PASS")]
    for name, verdict, rc, out in rows:
        print("%-32s %-26s rc=%s" % (name, verdict, rc))
        if verdict.startswith("FAIL"):
            for line in out.strip().splitlines()[-6:]:
                print("    " + line)
    if bad:
        print("MUTANT_BATTERY_FAIL %d/%d rows" % (len(bad), len(rows)))
        return 1
    print("MUTANT_BATTERY_OK %d/%d rows" % (len(rows), len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
