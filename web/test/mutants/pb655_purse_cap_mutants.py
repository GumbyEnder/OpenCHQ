#!/usr/bin/env python3
"""PB-655 mutant battery - take the cap check out of the peace readout and watch the purse lie.

Subject: web/test/nodes/pb268_peace_income.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (PB-655 AC(c)):

  clean                     the untouched tree: green, ONE_CTX_OK
  M-1-drops-the-cap-check   peaceIncomeOf stops comparing cash with the payload's cap, so a seat
                            sitting at 600b - above the shipped 500b cap, where the original pays
                            nothing - advertises 500M/s again -> the PB655-cap arms red
  M-2-cap-is-a-copied-number
                            the cap is hardcoded to the shipped 500000 instead of read off the
                            seat, so a retune (cap 700000) no longer un-pauses the same 600b seat
                            -> the "higher cap un-pauses" arm reds
  M-3-pause-flag-not-set     the paused shape is produced with `paused: true` replaced by a false
                            flag, so the readers never take the pause branch and the chip quotes a
                            rate-less "peace income  a second" instead of naming the cap -> the
                            "chip title does not name the pause" arm reds

The subject node's server arm needs the suite's own config shape (run.mjs main() clears
peace.mandatoryUnits so a room opens at war instead of spending 129.6 s of real time). This battery
writes that same fixture into its temp dir and points OPENCHQ_CONFIG at it, so the mutant is graded
on the shipped rule and not on a two-minute wait.
"""
import json
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb655_purse_cap_mutants", env_prefix="PB655")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb268_peace_income.mjs"
RUNNER = "web/test/run-one-node.mjs"
COMMAND = "web/public/command.mjs"

CAP_LINE = ("  if (Number.isFinite(cap) && cap > 0 && Number.isFinite(cash) && cash >= cap) {\n")

MUTANTS = [
    (
        "M-1-drops-the-cap-check", COMMAND,
        CAP_LINE,
        "  if (false) { // MUTANT M-1: the cap check is gone\n",
        "PB655-cap",
    ),
    (
        "M-2-cap-is-a-copied-number", COMMAND,
        "  const cap = Number(tick.cap);\n",
        "  const cap = 500000; // MUTANT M-2: the cap is a copy of the shipped number, not the payload's\n",
        "higher cap un-pauses",
    ),
    (
        "M-3-pause-flag-not-set", COMMAND,
        "    return { paused: true, cap };\n",
        "    return { paused: false, cap }; // MUTANT M-3: the pause is produced but not flagged\n",
        "does not name the pause",
    ),
]


def suite_config():
    """run.mjs main()'s own fixture config: the shipped file with the peace window cleared."""
    shipped = json.loads((ROOT_DIR / "config" / "game.json").read_text())
    shipped.setdefault("peace", {})["mandatoryUnits"] = {}
    path = pathlib.Path(tempfile.mkdtemp(prefix="pb655-mut-")) / "suite-game.json"
    path.write_text(json.dumps(shipped, indent=2))
    return path


CONFIG = suite_config()


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, ".", NODE_FILE], cwd=str(ROOT_DIR),
        env={**os.environ, "OPENCHQ_CONFIG": str(CONFIG)},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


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

    for name, rel, old, new, marker in MUTANTS:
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
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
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
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB655_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
