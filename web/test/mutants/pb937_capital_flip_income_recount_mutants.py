#!/usr/bin/env python3
"""PB-937 mutant battery - break a capital-flip income recount, and the pin must red.

PB-937's subject is the DYNAMIC income recount after a capital changes hands (card seam (b),
Manual p.27 read against p.23's capture rule). PB-150 pins the paying expression STATICALLY
(payoutFor over a hand-built room) and pb360 pins a type-4 city capture on the real board; neither
pins the flow this pin grades: a land unit takes an ENEMY CAPITAL, the recount moves the capital
between the two sides' tallies, leaves the loser's purse unchanged (its capital was the free one),
raises the winner's by one paying site (the captured capital is its second), and lands in the next
payday through the fresh tally.

The AC1 survey on base 7cd74290 found the capital bucketing written THREE times over INDEPENDENT
paths, and the -1 free-capital deduction in ONE shared expression:

  * occupy()'s capture walk (economy.mjs:686) builds `match.incomeSummary`, the tally pay()
    consumes - arm 1 reads it;
  * incomeCounts()/addToRow (economy.mjs:748) feeds payoutFor(), the chip/dialog readout, by
    RE-WALKING match.sites - it does not read the occupy tally - arm 2 reads it;
  * pay() (economy.mjs:921) calls sitetype.payingFromCounts(:88-90), the same expression
    incomeCounts calls at :780, to turn the tally into a payday - arm 3 reads it.

So the tally walk and the chip walk are two copies of the bucketing that must agree, and the
deduction is one expression feeding both. AC2 therefore takes the card's second branch: zero
product bytes, the flow pinned by web/test/nodes/pb937_capital_flip_income_recount.mjs (arms 1-3)
and graded here (AC3).

Three mutants, and the arms each one must red, as measured on this pin (a Red infantry takes Blue's
only capital; Blue opens 1 capital + 2 cities, Red 1 capital + 1 city; cityIncome is 50):

  M-1-no-free-capital        sitetype.mjs drops the -1 from payingFromCounts, so the first capital
                             is no longer free -> arms 2 + 3. The chip (payoutFor -> incomeCounts
                             -> payingFromCounts) and the payday (pay -> payingFromCounts) both red
                             on Red's recounted count (1 city + 2 capitals pays 3, not 2); arm 1
                             reads the RAW tally counts, which payingFromCounts never touches, and
                             stays green.
  M-2-tally-capital-to-wells economy.mjs occupy walk misroutes the capital bucket to wells, so the
                             tally pay() consumes under-counts Red's capitals -> arms 1 + 3. Arm 1
                             reads the tally (Red capitals 0, not 2) and arm 3's payday consumes
                             that tally (Red pays 1 site, not 2); arm 2's payoutFor re-walks the
                             sites through addToRow, which M-2 does not touch, and stays green.
  M-3-chip-capital-to-wells  economy.mjs addToRow (the incomeCounts/payoutFor path) misroutes the
                             capital bucket to wells -> arm 2 ONLY. The chip's Red paying count
                             drops to 1; arm 1's occupy tally and arm 3's payday both read the
                             occupy walk, which M-3 does not touch, and stay green.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and exits 1
with one ARMFAIL line per failed assertion. No server, no store, no browser.

Usage:  python3 web/test/mutants/pb937_capital_flip_income_recount_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb937_capital_flip_income_recount_mutants", env_prefix="PB937")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb937_capital_flip_income_recount.mjs"
ECONOMY = "web/server/economy.mjs"
SITETYPE = "web/server/sitetype.mjs"

# The shared paying expression, one line, 2-space indented (sitetype.mjs:89): the single door both
# incomeCounts and pay() pass before a count becomes a payday. Unique in its file (asserted below).
PAYING_FROM_COUNTS = "  return cities + Math.max(0, capitals - 1);"

# The occupy walk's capital bucket with its 4-space indent (economy.mjs:686). The three-line block
# is the anchor so the mutation cannot land on the addToRow (2-space) or pay-fallback (6-space)
# copy of the same lines; each block is unique and no block is a substring of another (asserted).
OCCUPY_BLOCK = (
    '    if (bucket === "city") row.cities += 1;\n'
    '    else if (bucket === "capital") row.capitals += 1;\n'
    '    else if (type === 5) row.wells += 1;'
)
OCCUPY_BLOCK_MUTANT = (
    '    if (bucket === "city") row.cities += 1;\n'
    '    else if (bucket === "capital") row.wells += 1; // MUTANT M-2: the capital is misrouted to wells\n'
    '    else if (type === 5) row.wells += 1;'
)

# addToRow's capital bucket with its 2-space indent (economy.mjs:748), the incomeCounts/payoutFor
# path the chip reads. Same three-line anchor discipline as the occupy block.
ADDROW_BLOCK = (
    '  if (bucket === "city") row.cities += 1;\n'
    '  else if (bucket === "capital") row.capitals += 1;\n'
    '  else if (type === 5) row.wells += 1;'
)
ADDROW_BLOCK_MUTANT = (
    '  if (bucket === "city") row.cities += 1;\n'
    '  else if (bucket === "capital") row.wells += 1; // MUTANT M-3: the chip capital is misrouted to wells\n'
    '  else if (type === 5) row.wells += 1;'
)

MUTANTS = [
    (
        "M-1-no-free-capital", SITETYPE, PAYING_FROM_COUNTS,
        "  return cities + Math.max(0, capitals); // MUTANT M-1: the first capital is no longer free",
        ["2", "3"],
    ),
    (
        "M-2-tally-capital-to-wells", ECONOMY, OCCUPY_BLOCK, OCCUPY_BLOCK_MUTANT,
        ["1", "3"],
    ),
    (
        "M-3-chip-capital-to-wells", ECONOMY, ADDROW_BLOCK, ADDROW_BLOCK_MUTANT,
        ["2"],
    ),
]

DRIVER = """\
// PB-937 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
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
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb937-web-data-"))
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
    return re.findall(r"ARMFAIL pb937 arm (\d)", out)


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
    print("\nPB937_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())