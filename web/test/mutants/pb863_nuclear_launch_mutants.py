#!/usr/bin/env python3
"""PB-863 mutant battery - the nuclear launch restrictions.

Subjects: web/test/nodes/pb863_nuclear_launch_restrictions.mjs (M-1),
web/test/nodes/pb516_refusal_order.mjs (M-2, M-3) and web/test/nodes/pb156_nuke.mjs (M-4), each
driven through web/test/run-one-node.mjs in the worktree under test. No HTTP.

The clean row runs all three subjects on the untouched tree. Each mutant restores one half of a
restriction and the declared red is the arm label the subject's first failing line names - or, for
M-4, the sentence pb156's third-launch arm throws, which carries no letter.

Verify-first: the capital ring, the home country and the three-nuke lead are all pinned already
(pb514_missile_shield, pb230_nuke_strike, pb516_refusal_order, pb156_nuke). What no existing
battery carries is the BITE on the home-country refusal, on the lead gate in either direction, and
on the 1918 refusal at useTool. Those are exactly the four rows below; the ring drop is already
pb516_order_mutants M-3 and the era sentence/pin pb523_era_gate_mutants M-1/M-2, and are not
repeated here.

Rows:
  clean                     all three subjects: green, ONE_CTX_OK
  M-1-era-1918-open         LATE_ERAS gains "1918"                        -> pb863 (a)
  M-2-home-refusal-dropped  nukestrike's home branch short-circuited      -> pb516 (a)
  M-3-lead-loose            `edge >= lead` becomes `edge > lead`          -> pb156 fourth-launch line
  M-4-lead-tight            `edge >= lead` becomes `edge >= lead - 1`     -> pb156 third-launch line

The lead rows grade pb156's letterless sentences on purpose: pb516's arms (a)/(b) assert the lead
refusal too, so a loosened gate reds pb516's arm (a) before (c) is ever reached - the letter would
lie about which half moved. pb156's fourth-launch and third-launch lines name the direction.

Usage:  python3 web/test/mutants/pb863_nuclear_launch_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb863_nuclear_launch_mutants", env_prefix="PB863")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"
NODE_863 = "pb863_nuclear_launch_restrictions.mjs"
NODE_516 = "pb516_refusal_order.mjs"
NODE_156 = "pb156_nuke.mjs"
LATE = "web/server/late.mjs"
NUKES = "web/server/nukestrike.mjs"

# The prefix each node throws under its fail() helper - the battery's arm regex reads it.
PREFIX = {NODE_863: "pb863", NODE_516: "pb516", NODE_156: "pb156"}

MUTANTS = [
    (
        "M-1-era-1918-open", NODE_863, LATE,
        'const LATE_ERAS = new Set(["1986", "2023", "9999"]);',
        'const LATE_ERAS = new Set(["1918", "1986", "2023", "9999"]); // MUTANT M-1: 1918 is a nuke era',
        ["a"],
    ),
    (
        "M-2-home-refusal-dropped", NODE_516, NUKES,
        "  if (here && here.country !== null && home.has(here.country)) {",
        "  if (false && here && here.country !== null && home.has(here.country)) { // MUTANT M-2: the home refusal is dropped",
        ["a"],
    ),
    (
        "M-3-lead-loose", NODE_156, LATE,
        "  if (edge >= lead) {",
        "  if (edge > lead) { // MUTANT M-3: the lead gate is one launch loose",
        ("substr", "a fourth launch went out with the other side on zero"),
    ),
    (
        "M-4-lead-tight", NODE_156, LATE,
        "  if (edge >= lead) {",
        "  if (edge >= lead - 1) { // MUTANT M-4: the lead gate is one launch tight",
        ("substr", "launch 3 of 3 was refused"),
    ),
]


def run_node(node_file):
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), node_file], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out, prefix):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+" + prefix + r":\s+\(([^)]+)\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []

    subjects = [NODE_863, NODE_516, NODE_156]
    clean_ok = True
    for node_file in subjects:
        rc, out = run_node(node_file)
        ok = rc == 0 and "ONE_CTX_OK" in out
        rows.append(("clean:" + node_file, "PASS" if ok else "FAIL(rc=%s)" % rc, rc, out))
        clean_ok = clean_ok and ok
    if not clean_ok:
        for name, verdict, code, body in rows:
            print("%-42s %s" % (name, verdict))
        print("\nPB863_MUTANTS FAIL - a clean subject is red, no mutant is meaningful")
        return 1

    for name, node_file, rel, old, new, want in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node(node_file)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        if isinstance(want, tuple) and want[0] == "substr":
            red_ok = rc != 0 and want[1] in out
            verdict_want = "red on \"" + want[1] + "\""
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif want[1] not in out:
                reasons.append("the sentence is not in the failure")
        else:
            arms = sorted(set(failed_arms(out, PREFIX[node_file])))
            want_arms = sorted(set(want))
            red_ok = rc != 0 and arms == want_arms
            verdict_want = " + ".join(want)
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want_arms:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want_arms))
        if red_ok and restored and before == after and not drift:
            verdict = "PASS(" + verdict_want + ")"
        else:
            if not restored or before != after:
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
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB863_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())