#!/usr/bin/env python3
"""PB-1044 mutant battery - the end lines a RED resignation writes on both seats.

BINDING: this battery grades web/test/nodes/pb1044_red_resign_end_lines.mjs and nothing else.
It edits the PRODUCT (web/server/view.mjs), never the node it grades, so a red names a real
product change and not a moved grader (PB-803 self-mutation rule). One arm, one mutant, 1:1.

The pin grades the card's arm (a): red resigns in a real room (the invite's side is the inviter's
side, lobby.mjs:1925/:1940-1941, so side:"red" seats the inviter red - the shape pb335's room 2
uses), red's frame end = ["We resigned","Our noble quest was lost!"], blue's = ["Opponent
resigned","We triumphed over villainy!"], and "Red resigned. Blue wins." closes both seats'
stored logs. At base 3368367 the red-resign END-LINE direction was DARK: the seat-keyed sibling
PB1040-E - view.mjs:921 keyed on the reader's seat instead of `result.by` - left pb465, pb594
and pb335 all green (AC1 probe: /mnt/nas/host-ops/openchq/pb1044/ac1-darkness.stdout). This
battery is the coverage the probe found missing.

Mutants:
  M-1-pb1040-E-seat-keyed-resign-line   view.mjs:921 `result.by === side` -> `side === "blue"`
                                        -> {A} red: the blue observer reads "We resigned" and
                                        the red resigner reads "Opponent resigned", so the
                                        frame-end assertions on BOTH seats go red. The note rows
                                        stay green (resultNote keys on `by`, view.mjs:942-947),
                                        so the arm reds on the frames, exactly as the pin's
                                        header says.

The sibling rows are the 1:1 proof: under M-1 the three end-line pins that were dark with it
(pb465, pb594, pb335) stay green on both legs, and the new pin is the ONLY red - the mutant
moves exactly one arm, and no in-tree pin reds beside it.

Protocol (the card's AC3): control green first on both legs - the _only.mjs leg (AC2) and the
run-one-node leg - then the mutant, exactly 1:1, binding header, the product restored
byte-for-byte with its md5 re-verified, and git dirty 0/0 at the end.

Every anchor occurs exactly once at base 3368367 (verified before writing this row):
  web/server/view.mjs   lines.push(result.by === side ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);

Usage:  python3 web/test/mutants/pb1044_red_resign_end_lines_mutants.py [--worktree <path>] [--log <path>]
OPENCHQ_DATA (the extracted board) is inherited; the pin's own store is a throwaway mkdtemp the
pin owns (OPENCHQ_WEB_DATA), so the real account database is never opened.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1044_red_resign_end_lines_mutants", env_prefix="PB1044")

NODE = "pb1044_red_resign_end_lines.mjs"
SIBLINGS = ["pb465_end_sentences.mjs", "pb594_endgame.mjs", "pb335_both_seats.mjs"]
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"

# The coded resign line (view.mjs:921). The mutant is PB-1040's sibling PB1040-E verbatim: the
# assignment keyed on the reader's seat instead of WHO resigned.
RESIGN_OLD = '    lines.push(result.by === side ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);'
RESIGN_SEAT_KEYED = '    lines.push(side === "blue" ? END_SENTENCES.resigned : END_SENTENCES.opponentResigned);  // MUTANT PB1040-E'

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-pb1040-E-seat-keyed-resign-line", VIEW, RESIGN_OLD, RESIGN_SEAT_KEYED, ["A"]),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def git_dirty():
    """Dirty = every porcelain line, tracked or not. The battery runs on the committed tree, so
    0/0 means the tree is exactly the commit before and after: the mutated product came back
    byte-for-byte and nothing stray was written into the tree."""
    out = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                         stdout=subprocess.PIPE, text=True).stdout
    return [line for line in out.splitlines() if line.strip()]


def run_leg(cmd, timeout=420):
    env = {k: v for k, v in os.environ.items() if k != "OPENCHQ_LOAD_HEADROOM"}
    proc = subprocess.run(cmd, cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True, timeout=timeout, env=env)
    return proc.returncode, proc.stdout


def run_standalone(node):
    return run_leg(["node", "web/test/nodes/_only.mjs", node], timeout=300)


def run_suite_ctx(node):
    return run_leg(["node", RUNNER, str(WT), node])


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message: 'A: ... | A: ...' -> ['A']."""
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([A-E]):", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def leg_arms(rc, out):
    """The red arm set of one leg: the standalone leg throws the joined message as an `Error:`
    line; the run-one-node leg carries it on its ONE_CTX_FAIL verdict line."""
    if rc == 0:
        return []
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    for m in re.finditer(r"^ONE_CTX_FAIL \S+: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def main():
    # PB-803: no row may edit a node this battery grades. The row carries the PRODUCT file.
    refuse_self_mutation("pb1044_red_resign_end_lines_mutants", [NODE] + SIBLINGS, MUTANTS)

    baseline = git_dirty()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    logs = []

    # ---- controls: the clean tree green on BOTH legs, the new pin first, then the siblings ----
    for node in [NODE] + SIBLINGS:
        s_rc, s_out = run_standalone(node)
        x_rc, x_out = run_suite_ctx(node)
        ok = s_rc == 0 and x_rc == 0 and ("ONE_OK" in s_out) and ("ONE_CTX_OK" in x_out)
        rows.append((node + "-clean", "PASS" if ok else "FAIL(GREEN REQUIRED)", 0,
                     "standalone rc=%s\n%s\nsuite-ctx rc=%s\n%s" % (s_rc, s_out, x_rc, x_out)))
        logs.append("===== %s clean\nstandalone rc=%s\n%s\nsuite-ctx rc=%s\n%s"
                    % (node, s_rc, s_out, x_rc, x_out))
        if not ok:
            print("the clean tree is already red for %s - the mutant proves nothing" % node)

    # ---- the mutant, 1:1: the new pin reds {A} on both legs, the siblings stay green ----------
    restores = []
    for name, rel, old, new, arms_wanted in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated = hashlib.md5(target.read_bytes()).hexdigest()
        print("BINDING %s :: %s md5 pre=%s mutated=%s" % (name, rel, before, mutated), flush=True)
        try:
            results = {}
            for node in [NODE] + SIBLINGS:
                s_rc, s_out = run_standalone(node)
                x_rc, x_out = run_suite_ctx(node)
                results[node] = (s_rc, s_out, x_rc, x_out)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
        restores.append((name, rel, before, mutated, after, restored))
        print("RESTORED %s md5 pre==restored=%s" % (rel, before) if (restored and before == after)
              else "RESTORE-FAILED %s md5 pre=%s after=%s byte-identical=%s" % (rel, before, after, restored),
              flush=True)
        want = sorted(set(arms_wanted))
        for node in [NODE] + SIBLINGS:
            s_rc, s_out, x_rc, x_out = results[node]
            s_arms, x_arms = leg_arms(s_rc, s_out), leg_arms(x_rc, x_out)
            logs.append("===== %s -> %s\nstandalone rc=%s arms=%s\n%s\nsuite-ctx rc=%s arms=%s\n%s"
                        % (name, node, s_rc, s_arms, s_out, x_rc, x_arms, x_out))
            if node == NODE:
                ok = (s_rc != 0 and x_rc != 0 and s_arms == want and x_arms == want)
                verdict = ("PASS(red {%s} both legs)" % " + ".join(want)) if ok else (
                    "FAIL(standalone rc=%s arms=%s; suite-ctx rc=%s arms=%s)" % (s_rc, s_arms, x_rc, x_arms))
            else:
                ok = s_rc == 0 and x_rc == 0
                verdict = "PASS(green, 1:1)" if ok else (
                    "FAIL(RED beside the pin: standalone rc=%s, suite-ctx rc=%s)" % (s_rc, x_rc))
            rows.append((name + " -> " + node, verdict, s_rc, ""))

    # ---- restore verification: md5 identical, git dirty 0/0 -----------------------------------
    dirty = git_dirty()
    md5_ok = all(r[5] and r[2] == r[4] for r in restores) and len(restores) == len(MUTANTS)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, _ in rows:
        print(("%-" + str(width) + "s  %s") % (name, verdict))
    print("view.mjs md5 restored on every row: %s" % md5_ok)
    print("git dirty lines: %d" % len(dirty))
    if dirty:
        print("\n".join(dirty))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))

    bad = [row for row in rows if not row[1].startswith("PASS")]
    ok = (not bad) and (not dirty) and (not baseline) and md5_ok
    print("\nPB1044_MUTANTS " + ("OK" if ok else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required, md5 restored on every row, dirty=" +
          str(len(dirty)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())