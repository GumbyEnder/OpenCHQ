#!/usr/bin/env python3
"""PB-1042 mutant battery - the nearest-first target priority of the sea attack dispatch.

BINDING: this battery grades web/test/nodes/pb1042_attack_dispatch_target_choice.mjs and nothing
else. It edits the PRODUCT (web/server/bot.mjs), never the node it grades, so a red names a real
product change and not a moved grader (PB-803 self-mutation rule). One arm, one mutant, 1:1.

The pin grades arm (b) "which targets it picks first, as coded" - the NEAREST-FIRST facet: with more
than one enemy ship in a hull's allowed set, selectCombatTargets (bot.mjs:439) sorts the candidates
ascending on distance (bot.mjs:450) and files allowed[0], the closest, with that ship's distance.
At base 3368367 the facet was DARK: the AC1 probe P-2 reversed the sort and t032_bot_combat,
pb787_attack_tail, pb242_sea_aim and pb806_tail_air all stayed green
(/mnt/nas/host-ops/openchq/pb1042/darkness-probe.stdout). This battery is the coverage the probe
found missing.

Mutants:
  M-1-farthest-first   the sort reads b.distance - a.distance   -> (b-nearest) red

M-1 is the exact inverse of the coded rule: the hull is pointed at the FARTHEST enemy instead of the
nearest. The pin states the claim three ways (target id, distance field, "not the farthest"), so the
mutant reds on the target-id assertion and the sentence below is the one it prints.

Protocol (the card's AC3): control green first on both legs - the _only.mjs leg (AC2) and this
battery's run-one-node leg - then one mutant per arm, exactly 1:1, binding header, the product
restored byte-for-byte with its md5 re-verified, and git dirty 0/0 at the end.

Usage:  python3 web/test/mutants/pb1042_attack_dispatch_target_choice_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1042_attack_dispatch_target_choice_mutants", env_prefix="PB1042")

NODE = "pb1042_attack_dispatch_target_choice.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

MUTANTS = [
    # The coded rule is `a.distance - b.distance` (nearest first). Inverting it points the hull at
    # the farthest enemy - the one regression the darkness probe proved no in-tree pin caught.
    (
        "M-1-farthest-first", BOT,
        "      .sort((a, b) => a.distance - b.distance);",
        "      .sort((a, b) => b.distance - a.distance); // MUTANT M-1",
        "the hull was not pointed at its nearest enemy ship",
    ),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        env={k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"},
        timeout=420,
    )
    return proc.returncode, proc.stdout


def git_dirty():
    """Dirty = a TRACKED file left modified. The battery's own two artifacts (the pin and this
    battery) are untracked additions and are the point of the card, not dirt; `??` is excluded.
    The mutated product (bot.mjs) is the file that must come back clean."""
    out = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                         stdout=subprocess.PIPE, text=True).stdout
    return [line for line in out.splitlines() if line.strip() and not line.startswith("??")]


def main():
    # PB-803: a row may not edit the node this battery grades.
    refuse_self_mutation("pb1042_attack_dispatch_target_choice_mutants", NODE, MUTANTS)

    rows = []
    logs = []
    print("worktree=%s" % WT)
    bot_md5_before = md5(WT / BOT)

    # ---- control: the clean tree must be green, or a mutant proves nothing ----
    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    # ---- one mutant per arm, 1:1 ----
    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        edits = old if isinstance(old, list) else [(old, new)]
        for o, n in edits:
            if text.count(o) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(o), rel))
                return 1
            text = text.replace(o, n)
        target.write_bytes(text.encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    # ---- restore verification: md5 identical, git dirty 0 ----
    bot_md5_after = md5(WT / BOT)
    restored = bot_md5_after == bot_md5_before
    dirty = git_dirty()

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-56s rc=%d") % (name, verdict, rc))
    print("bot.mjs md5 restored: %s (%s -> %s)" % (restored, bot_md5_before, bot_md5_after))
    print("git dirty lines: %d" % len(dirty))
    if dirty:
        print("\n".join(dirty))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))

    bad = [row for row in rows if not row[1].startswith("PASS")]
    ok = (not bad) and restored and (not dirty)
    print("\nPB1042_MUTANTS " + ("OK" if ok else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required, md5 restored=" + str(restored) +
          ", dirty=" + str(len(dirty)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())