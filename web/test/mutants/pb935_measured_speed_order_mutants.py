#!/usr/bin/env python3
"""PB-935 mutant battery - break the measured tank-vs-infantry speed ordering, and the pin must red.

PB-935's subject is the movement seam the 2026-12-23 live playtest saw (card #18600): over the
same open ground the tank's ETA preview and its actual arrival both beat the infantry's (Manual
p.9 / p.21-23). The verify-first survey on base 0358e820 found the other two seams already
pinned - move_eta.mjs (PB-096) grades quote==measured arrival per unit, and pb920 (issueOrder
write order) + pb906 (tickEntrench stillness) grade entrenchment clearing on move, each with its
own battery - while the measured CROSS-UNIT ordering was unguarded: speeds.mjs grades the config
table's orderings only, move_eta never compares the two arrivals, and no battery touches the
per-kind meter fill (DS:0x19a6: infantry fills 12, tank 24) that gives tracks their speed. The
pin is web/test/nodes/pb935_measured_speed_order.mjs (arms a-d).

Four mutants, and the arms each one must red, as designed against the pin:

  M-1-allowance-flat   rules.mjs's kindAllowance reads every kind's fill from the foot row ->
                       arms a + b + d: the tank now fills 12 like the infantry, so it arrives at
                       the infantry's round (arm a reds on the strict ordering), its quote
                       collapses to the infantry's (arm b), and the allowance accessor no longer
                       orders tracks above foot (arm d). Arm c's band survives - a 1:1 ratio is
                       still "at most 2x" - which is exactly why arm c needs its own mutant.
  M-2-quote-fill-flat  move.mjs's walkRounds fills every metered kind at 12 in the QUOTE only ->
                       arm b ONLY: the preview now quotes the tank at the infantry's round, while
                       the walk itself (resources.mjs) still fills the tank at 24, so the measured
                       ordering (arm a), the band (arm c) and the accessors (arm d) all stay
                       green. The preview is the only door this mutant touches.
  M-3-walk-fill-flat   resources.mjs's peace-branch fill caps every kind at 12 in the WALK only
                       -> arm a ONLY: the tank now needs two rounds of fill per step like the
                       infantry, so both arrive on the same round and the strict ordering reds.
                       The quote (walkRounds) and the accessors are untouched, and the 1:1 ratio
                       keeps the band green.
  M-4-infantry-crawl   rules.mjs's kindAllowance hands the foot row a third of its fill ->
                       arm c ONLY: the ordering survives (the tank is still strictly faster), the
                       quotes still order, the accessors still order - but the infantry's walk
                       stretches past 2x the tank's, and the Manual p.9 band opens. This is the
                       mutant that proves arm c grades the band and not just the ordering.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output,
because a battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and
exits 1 with one ARMFAIL line per failed assertion. No server, no store, no browser.

Usage:  python3 web/test/mutants/pb935_measured_speed_order_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb935_measured_speed_order_mutants", env_prefix="PB935")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb935_measured_speed_order.mjs"
RULES = "web/server/rules.mjs"
MOVE = "web/server/move.mjs"
RESOURCES = "web/server/resources.mjs"

# kindAllowance's table read, 2-space indented inside rules.mjs's kindAllowance - the one place
# the 0x19a6 row is read by code.
ALLOWANCE_READ = "  const value = Number(table[code]);"

# walkRounds' per-pass fill, 6-space indented - the quote's own fill (PB-675: the kind the piece
# CARRIES at the end of the pass). One occurrence; the walk's fill lives in resources.mjs.
QUOTE_FILL = "      const fill = metered ? kindAllowance(codeEnd) : rate;"

# billPieceMeters' peace-branch fill with its guard line - the branch a 1986 cold-war room runs
# (settleMetersOnly bills with atWar=false). The war branch carries the same fill line at 4-space
# indent without the guard, so the pair is unique.
WALK_FILL = (
    "    if (!atWar) {\n"
    "      piece.meter = Math.min(cap, meter + allow);"
)

MUTANTS = [
    (
        "M-1-allowance-flat", RULES, ALLOWANCE_READ,
        "  const value = Number(table[1]); // MUTANT M-1: every kind fills at the foot rate",
        ["a", "b", "d"],
    ),
    (
        "M-2-quote-fill-flat", MOVE, QUOTE_FILL,
        "      const fill = metered ? 12 : rate; // MUTANT M-2: the quote fills every kind at the foot rate",
        ["b"],
    ),
    (
        "M-3-walk-fill-flat", RESOURCES, WALK_FILL,
        "    if (!atWar) {\n"
        "      piece.meter = Math.min(cap, meter + Math.min(allow, 12)); // MUTANT M-3: the walk fills tracks at the foot rate",
        ["a"],
    ),
    (
        "M-4-infantry-crawl", RULES, ALLOWANCE_READ,
        "  const value = code === 1 ? 3 : Number(table[code]); // MUTANT M-4: foot crawls at a third of its fill",
        ["c"],
    ),
]

DRIVER = """\
// PB-935 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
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
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb935-web-data-"))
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
            stderr=subprocess.STDOUT, text=True, timeout=300,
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
    return re.findall(r"ARMFAIL pb935 arm ([a-d])", out)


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
    print("\nPB935_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())