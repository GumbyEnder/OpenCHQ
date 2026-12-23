#!/usr/bin/env python3
"""PB-924 mutant battery - pull a fog-of-war seam out of the product, and the re-landed pin must red.

PB-924's subject is the 1986 fog-of-war payload seam on the CURRENT base (af6861fb): the peacetime
concealment gate (view.mjs liveSight/seenReason), the Intel Scan stamp + opponent alert (late.mjs),
and the mandatory-peace lock + the lift at war (peace.mjs resumeWar / view.mjs sight). The pin that
grades the seam is web/test/nodes/pb857_fog_peace.mjs - the PB-857 guard, accepted at 662c046 on
branch pb857-fog-intel-peace, which was never merged into the web lineage and is re-landed here
(PB-924 AC2; the graded product files are byte-identical between 662c046 and af6861fb, md5-verified).
This battery is the mutation instrument PB-857 never shipped (PB-924 AC3).

Five mutants, and the arms each one must red, as measured on this pin:

  M-1 peace-sight-leak          view.mjs liveSight's `if (peace || hidden) return false;` loses the
                                peace term -> the enemy rides on ordinary sight during the cold war:
                                (pb857 arm 1) + (pb857 arm 2) - arm 2's pre-scan absence, the
                                "nothing rides before the bar" read and the source="intel" naming
                                all fail through the same leak.
  M-2 old-round-stamp           late.mjs stamps `piece.revealedRound = round - 1;` instead of the
                                scan round -> (pb857 arm 2) only, twice over: the stamp assertion
                                reds, AND scanGate's "marked by this pass" equality
                                (revealedRound === scan.round, scan.mjs) also fails, so the bar
                                reveal drops off the wire through the same arm. EXPECTED COLLATERAL:
                                the pin prints one THROWN line when the bar block reads the missing
                                piece's source; collateral, not an arm.
  M-3 silenced-opponent         late.mjs stops pushing the intel_seen event -> (pb857 arm 2) only:
                                "the opponent must be told an Intel Scan is taking place" reds.
  M-4 peace-lock-refusal-removed peace.mjs resumeWar's `if (left > 0) {` refusal gate becomes dead
                                -> (pb857 arm 3) only: Begin Hostilities succeeds while the window
                                still holds units; every lock assertion in arm 3 reds, the lift still
                                works, and no assertion throws.
  M-5 no-lift-at-war            view.mjs liveSight returns false unconditionally -> the peacetime
                                hiding never lifts: (pb857 arm 3) only. EXPECTED COLLATERAL: the
                                guard's lift block reads `shown.source` after the lift assertion
                                fails, so the pin also prints one THROWN line; the ARMFAIL lines are
                                the verdict, the THROWN line is documented collateral, not an arm.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and exits 1
with one ARMFAIL line per failed assertion. No server, no store, no browser.

Usage:  python3 web/test/mutants/pb924_fog_peace_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore.
"""
import hashlib
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb924_fog_peace_mutants", env_prefix="PB924")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb857_fog_peace.mjs"
VIEW = "web/server/view.mjs"
LATE = "web/server/late.mjs"
PEACE = "web/server/peace.mjs"

# The liveSight peace gate, one line, 2-space indented: the single door the cold war closes.
SIGHT_GATE = "  if (peace || hidden) return false;"

# The intel_seen push with its 4-space indent and its comment-free single line, as it sits in late.mjs.
INTEL_SEEN = (
    '    events.push({ type: "intel_seen", side: side === "blue" ? "red" : "blue", by: side, round });'
)

MUTANTS = [
    (
        "M-1-peace-sight-leak", VIEW, SIGHT_GATE,
        "  if (hidden) return false;",
        ["1", "2"],
    ),
    (
        "M-2-old-round-stamp", LATE,
        "      piece.revealedRound = round;",
        "      piece.revealedRound = round - 1;",
        ["2"],
    ),
    (
        "M-3-silenced-opponent", LATE, INTEL_SEEN,
        "    // MUTANT M-3: the opponent is never told the scan was read.",
        ["2"],
    ),
    (
        "M-4-peace-lock-refusal-removed", PEACE,
        "  if (left > 0) {",
        "  if (false) { // MUTANT M-4: the mandatory window no longer refuses the press.",
        ["3"],
    ),
    (
        "M-5-no-lift-at-war", VIEW, SIGHT_GATE,
        "  return false; // MUTANT M-5: sight never answers, at peace or at war.",
        ["3"],
    ),
]

DRIVER = """\
// PB-924 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
// Written into the throwaway OPENCHQ_WEB_DATA dir by the battery; never committed.
const [target] = process.argv.slice(2);
const mod = await import(target);
const lines = [];
try {
  await mod.run({ fail: (msg) => lines.push("ARMFAIL " + msg) });
} catch (err) {
  lines.push("THROWN: " + (err && err.message ? err.message : String(err)));
}
if (lines.length) {
  for (const line of lines) console.log(line);
  process.exit(1);
}
console.log("ONE_OK " + target);
"""


def run_pin():
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb924-web-data-"))
    try:
        driver = scratch / "driver.mjs"
        driver.write_text(DRIVER)
        target = (ROOT_DIR / PIN).resolve().as_uri()
        env = dict(os.environ)
        env["OPENCHQ_WEB_DATA"] = str(scratch)
        env.setdefault("OPENCHQ_DATA", "/mnt/nas/Projects/Command HQ/modern/extracted")
        proc = subprocess.run(
            ["node", str(driver), target],
            cwd=str(ROOT_DIR), env=env, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, timeout=180,
        )
        return proc.returncode, proc.stdout
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (one ARMFAIL line per failed assertion)."""
    return re.findall(r"ARMFAIL pb857 arm (\d+)", out)


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red arm " + " + arm ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB924_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())