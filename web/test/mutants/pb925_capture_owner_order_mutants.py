#!/usr/bin/env python3
"""PB-925 mutant battery - break the capture-flip ordering, and the pin must red.

PB-925's subject is the capture log-before-setOwner ordering in web/server/economy.mjs
(frodo #18459/#18461 follow-up #2, Manual p.23). The AC1 audit on base 44e6f5c0 found the
flagged shape at ONE place - the occupy() walk queues the capture event (economy.mjs:603)
before setOwner (:621) - and found it already guarded: the three interposed calls
(recordNationSway late.mjs:435, recordSiteProvenance provenance.mjs:42, the countryWasNeutral
read) are pure writes that cannot throw, setOwner (owners.mjs:29-37) is a property write that
cannot throw, and the delivery shape (events is occupy-local; tick.mjs:200-203 propagates;
lobby.mjs:2980-2987 delivers only after tickMatch returns; main.mjs:790-794 catches) kills the
event with any exception. The oil producer capture() (:442-462) is already flip-first (449
before 461). AC2 therefore takes the card's second branch: zero product bytes, the invariant
pinned by web/test/nodes/pb925_capture_owner_order.mjs (arms 1-4) and graded here (AC3).

Three mutants, and the arms each one must red, as measured on this pin:

  M-1-owner-write-throws            owners.mjs setOwner throws after its early-return check,
                                     standing in for a flip that fails -> arms 1 + 3: both
                                     success arms wrap the producer call and red on
                                     "must return its events ... threw"; the throw-gate arms 2
                                     and 4 still see their expected throw and stay green.
  M-2-swallowed-flip-rides-the-event economy.mjs wraps the walk's setOwner in try/catch and
                                     swallows the refusal -> arm 2 ONLY: the refused site's
                                     setter throws without assigning, the swallow lets occupy()
                                     return the capture event anyway, and the pin reds on
                                     "must make occupy() throw", "must never emit a capture
                                     event" and "no 'We liberated' line may be built for an
                                     unflipped owner byte" - the false liberation line
                                     frodo's follow-up feared, made real and caught. Arms 1, 3
                                     and 4 never hit a throwing setter through the patched
                                     line's path they exercise and stay green.
  M-3-oil-event-without-flip        economy.mjs drops capture()'s setOwner line -> arms 3 + 4:
                                     the oil event is returned for a field whose owner byte
                                     never moved ("must flip before capture() returns" reds),
                                     and the throw-gate arm 4 reds because no write is
                                     attempted, so nothing throws ("must make capture()
                                     throw" reds). Arms 1 and 2 walk the occupy path, which
                                     M-3 does not touch, and stay green.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output,
because a battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and
exits 1 with one ARMFAIL line per failed assertion. No server, no store, no browser.

Usage:  python3 web/test/mutants/pb925_capture_owner_order_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb925_capture_owner_order_mutants", env_prefix="PB925")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb925_capture_owner_order.mjs"
ECONOMY = "web/server/economy.mjs"
OWNERS = "web/server/owners.mjs"

# The early-return line of setOwner, one line, 2-space indented: the single door every owner
# write passes before the byte moves.
OWNER_GUARD_LINE = "  if (site.owner === next) return next;"

# The walk's flip with its 6-space indent, as it sits at economy.mjs:621 (the seedOwners call at
# :201 carries 4 spaces and a trailing comment, the oil flip at :449 carries 2 - each anchor is
# unique in its file, asserted by the count check below).
WALK_FLIP = "      setOwner(match, site, side);"

# The oil flip at economy.mjs:449, 2-space indented.
OIL_FLIP = "  setOwner(match, field, side);"

MUTANTS = [
    (
        "M-1-owner-write-throws", OWNERS, OWNER_GUARD_LINE,
        '  if (site.owner === next) return next;\n'
        '  throw new Error("PB925_M1: the owner write is refused");',
        ["1", "3"],
    ),
    (
        "M-2-swallowed-flip-rides-the-event", ECONOMY, WALK_FLIP,
        "      try { setOwner(match, site, side); } catch (pb925_m2_err) { void pb925_m2_err; }"
        " // MUTANT M-2: the refused flip is swallowed and the event rides on",
        ["2"],
    ),
    (
        "M-3-oil-event-without-flip", ECONOMY, OIL_FLIP,
        "  // MUTANT M-3: the oil field's flip is skipped.",
        ["3", "4"],
    ),
]

DRIVER = """\
// PB-925 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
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
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb925-web-data-"))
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
    return re.findall(r"ARMFAIL pb925 arm (\d)", out)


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
    print("\nPB925_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())