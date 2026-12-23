#!/usr/bin/env python3
"""PB-933 - mutant battery for the opponent tab's redaction trio.

The pin is web/test/nodes/pb933_opponent_tab_redaction_trio.mjs. Each mutant moves
one link of the chain - the wire (view.mjs), the model (dialogs.mjs), or a printed
row (app.js) - by exactly one expression, then runs the pin and requires it to fail
on the declared arms and on nothing else:

  M-1  the wire ships the foe's purse   (view.mjs)    arms: a
  M-2  the model copies the own purse   (dialogs.mjs) arms: b, c, f
  M-3  the foe line prints millions     (dialogs.mjs) arms: c, f
  M-4  the balance row stops printing ? (app.js)      arms: d
  M-5  the cities row prints the purse  (app.js)      arms: e

Cascade note: M-2 and M-3 move functions the whole chain consumes, so they redden
every arm that reads that function's output - the pin collects ALL failing arms and
reports the full set, and the declared sets below are exact. A mutant that reddens
an arm it does not declare is a wrong verdict, not a partial pass.

Contract (PB-415):
  python3 pb933_opponent_tab_redaction_trio_mutants.py [--worktree PATH] [--log PATH] [WORKTREE]

  --worktree (or the positional argument, or PB933_MUTANTS_WT) is the tree to mutate.
  Default: the tree this file ships in. It is NEVER the shared checkout.
  --log (or PB933_MUTANTS_LOG) appends the verdict table to a file.

Verdict line, last line of stdout, and the contract with the reader:
  PB933_MUTANTS OK - 6/6 rows as required        rc 0
  PB933_MUTANTS FAIL - <why>                     rc 1

A mutant whose named arm does not redden, a mutant that reddens an arm it did not
declare, a clean tree that is already red, a file that does not come back
byte-identical, or a tree that is dirty at the end are all FAIL. A crash is reported
as FAIL with the exception's type, message and origin - a battery that cannot answer
says so; it does not quietly pass.
"""
import argparse
import hashlib
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

RES = Path(__file__).resolve().parents[2]
BATTERY = "pb933_opponent_tab_redaction_trio_mutants"
PREFIX = "PB933_MUTANTS"
NODE_FILE = "pb933_opponent_tab_redaction_trio.mjs"
RUNNER = "web/test/run-one-node.mjs"

# (name, product file, exact anchor, mutant text, arms the mutant must redden)
MUTANTS = (
    ("M-1-the-wire-ships-the-foe-purse", "web/server/view.mjs",
     '  const opponent = { income: { cities: payday.cities, amount: payday.amount } };',
     '  const opponent = { income: { cities: payday.cities, amount: payday.amount }, '
     'cash: (match.sides[enemySide] || {}).cash }; // MUTANT M-1: the foe purse rides the wire',
     ["a"]),
    ("M-2-the-model-copies-the-own-purse-into-the-foe-line", "web/public/dialogs.mjs",
     'amount: Number(room.opponent.income.amount) || 0',
     'amount: Number(room.seat && room.seat.cash) || 0 '
     '// MUTANT M-2: the foe line carries the viewer own purse',
     ["b", "c", "f"]),
    ("M-3-the-foe-line-prints-millions", "web/public/dialogs.mjs",
     '  return income ? formatBillions(income.amount) + "b per round" : "unknown";',
     '  return income ? String(income.amount) + "M per round" : "unknown"; '
     '// MUTANT M-3: the foe line quotes millions',
     ["c", "f"]),
    ("M-4-the-balance-row-stops-printing-ques", "web/public/app.js",
     '      definition(foe, "Opponent balance", "???");',
     '      definition(foe, "Opponent balance", "withheld"); '
     '// MUTANT M-4: the balance row no longer prints ???',
     ["d"]),
    ("M-5-the-cities-row-prints-the-purse", "web/public/app.js",
     '      definition(foe, "Opponent cities paid", String(model.opponent.income.cities));',
     '      definition(foe, "Opponent cities paid", String(model.opponent.income.amount)); '
     '// MUTANT M-5: the cities row prints the payday figure',
     ["e"]),
)


def say(line, log):
    print(line)
    if log:
        with open(log, "a") as fh:
            fh.write(line + "\n")


def md5_file(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def run_node(root):
    """(rc, stdout+stderr) for one run of the pin in the given tree."""
    proc = subprocess.run(
        ["node", RUNNER, str(root), NODE_FILE],
        cwd=str(root), capture_output=True, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout + proc.stderr


# The pin reports every failing arm in one line: "arms red (b,c,f): ...". A run that
# reddens nothing is green; a run that throws before the arm pass still reddens the
# arms whose assertions threw, so the set is exact either way.
ARMS_RE = re.compile(r"arms red \(([a-z,]+)\)")


def failed_arms(out):
    m = ARMS_RE.search(out)
    if not m:
        return set()
    return set(m.group(1).split(","))


def dirty_set(root):
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(root),
                          capture_output=True, text=True)
    return {line[3:] for line in proc.stdout.splitlines() if line.strip()}


def main():
    ap = argparse.ArgumentParser(description=BATTERY)
    ap.add_argument("--worktree", default=os.environ.get(PREFIX + "_WT"))
    ap.add_argument("--log", default=os.environ.get(PREFIX + "_LOG"))
    ap.add_argument("wt_positional", nargs="?", default=None)
    args = ap.parse_args()
    wt = Path(args.worktree or args.wt_positional or RES).resolve()

    if not os.environ.get("OPENCHQ_DATA"):
        say("FAIL %s :: bad invocation: OPENCHQ_DATA is not set (the board extract path)"
            % BATTERY, args.log)
        return 64
    node = wt / "web" / "test" / "nodes" / NODE_FILE
    if not node.is_file():
        say("FAIL %s :: bad invocation: %s does not exist" % (BATTERY, node), args.log)
        return 64

    say("%s worktree=%s HEAD=%s" % (BATTERY, wt,
        subprocess.run(["git", "rev-parse", "HEAD"], cwd=str(wt),
                       capture_output=True, text=True).stdout.strip()), args.log)

    # The products each mutant touches, and their md5 before anything is planted.
    products = sorted({rel for _, rel, _, _, _ in MUTANTS})
    before = {}
    for rel in products:
        p = wt / rel
        if not p.is_file():
            say("FAIL %s :: bad invocation: %s does not exist" % (BATTERY, p), args.log)
            return 64
        before[rel] = md5_file(p)

    # The tree must be clean and the pin green before a single byte is planted, or
    # every verdict below would be measuring someone else's damage.
    dirty0 = dirty_set(wt)
    if dirty0:
        say("FAIL %s :: the tree is not clean before the battery starts: %s"
            % (BATTERY, ", ".join(sorted(dirty0)[:5])), args.log)
        return 1
    rc, out = run_node(wt)
    if rc != 0 or "ONE_CTX_OK" not in out:
        say("FAIL %s :: the clean tree is already red on the pin (rc=%d): %s"
            % (BATTERY, rc, out.strip().splitlines()[-1] if out.strip() else "<no output>"),
            args.log)
        return 1
    say("control  clean tree, pin green (ONE_CTX_OK)", args.log)

    rows = []
    all_ok = True
    for name, rel, old, new, arms_wanted in MUTANTS:
        target = wt / rel
        raw = target.read_bytes()
        text = raw.decode()
        if text.count(old) != 1:
            say("FAIL %s :: %s: anchor found %d times, expected exactly 1"
                % (BATTERY, name, text.count(old)), args.log)
            return 1
        target.write_bytes(text.replace(old, new, 1).encode())
        try:
            t0 = time.time()
            rc, out = run_node(wt)
            secs = time.time() - t0
        finally:
            target.write_bytes(raw)
        arms_seen = failed_arms(out)
        want = set(arms_wanted)
        if rc == 0 and "ONE_CTX_OK" in out:
            verdict = "FAIL(the pin stayed green - the mutant is not observable)"
        elif arms_seen != want:
            verdict = "FAIL(arms %s, expected %s)" % (
                ",".join(sorted(arms_seen)) or "<none>", ",".join(sorted(want)))
        else:
            verdict = "PASS(red on %s)" % ",".join(sorted(arms_seen))
        if not verdict.startswith("PASS"):
            all_ok = False
        restored = md5_file(target) == before[rel]
        if not restored:
            all_ok = False
        rows.append((name, verdict, secs, restored))
        say("%-46s %-42s %5.1fs restored=%s" % (name, verdict, secs, restored), args.log)

    # Every product must come back byte-identical, and the tree must end clean.
    for rel in products:
        if md5_file(wt / rel) != before[rel]:
            say("FAIL %s :: %s did not come back byte-identical" % (BATTERY, rel), args.log)
            all_ok = False
    dirty1 = dirty_set(wt)
    if dirty1:
        say("FAIL %s :: the tree is dirty after the battery: %s"
            % (BATTERY, ", ".join(sorted(dirty1)[:5])), args.log)
        all_ok = False
    for rel in products:
        after = md5_file(wt / rel)
        say("md5 %s: before=%s after=%s identical=%s"
            % (rel, before[rel], after, after == before[rel]), args.log)
    say("md5 identical: " + ("yes" if all_ok else "no"), args.log)

    if all_ok:
        say("%s OK - %d/%d rows as required" % (PREFIX, len(rows) + 1, len(rows) + 1),
            args.log)
        return 0
    say("%s FAIL - see rows above" % PREFIX, args.log)
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:  # noqa: BLE001 - a crash is a verdict, printed with its origin
        print("FAIL %s :: %s: %s at %s:%s"
              % (BATTERY, type(exc).__name__, exc, Path(__file__).name,
                 sys.exc_info()[-1].tb_lineno if sys.exc_info()[-1] else "?"))
        sys.exit(1)