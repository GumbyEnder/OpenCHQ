#!/usr/bin/env python3
"""PB-936 mutant battery - break the city militia's UNOWNED-SITE leg, and the pin must red.

PB-936's subject is the militia seam the combat card names (routed off #18610): the land-combat
decrement / elimination and the city militia defence (Manual p.9, p.21-26, p.23-26). The
verify-first survey on base c1092320 found the militia's ENEMY-owned occupancy beat already
pinned three times over - pb286 (the 2-damage beat on a piece standing in the city), pb288 (the
removed exchange-rider arm, PM 9779 §4) and pb216 (militia-as-producer / footprint reach) - while
the SECOND value of the militia table was unguarded: no node pin reads militiaNeutralDamage and
no battery mutates the militia arm's body (combat.mjs:876-1007). The pin is
web/test/nodes/pb936_militia_defence.mjs (arms a-d).

The unowned-site leg (PB-349 D11 two-value table, docs/re/COMBAT.md s5 :228-231): a squatter on an
unowned site pays 20 until the capture lands, the 20 is NOT floored so it kills a weakened unit
(the DOSBox unowned-site k7 leg read 25 -> 5 -> 0, slot cleared; Manual p.10), an unowned site
pins NOBODY (9075 writes the refill byte, not the 0xfff6 pin store - PB-357), and the log still
attributes the beat to the city.

Four mutants, and the arms each one must red, as designed against the pin:

  M-1-neutral-flat      combat.mjs's amount selection reads the owned value for BOTH sites ->
                        arms a + b: the squatter now pays 2 instead of 20 (arm a reds on the
                        amount), and a 20-strength unit is no longer killed by it (arm b reds on
                        the missing elimination). The pin veto (arm c) and the attribution (arm d)
                        survive - neither reads the amount.
  M-2-kill-off          combat.mjs's doom add is short-circuited -> arm b ONLY: the unowned 20
                        still lands and the squatter's strength still hits 0, but nothing dooms
                        it, so no destroyed row reads and the dead unit stays on the board. The
                        amount (arm a), the pin veto (arm c) and the log row (arm d) are untouched.
  M-3-neutral-pin       militiaPinWrite's neutral branch returns "set" -> arm c ONLY: a squatter
                        on an unowned site is now pinned, which the original never does (9075
                        writes the refill, not the pin store). The amount (arm a), the kill (arm
                        b - the squatter dies regardless) and the log row (arm d - it does not
                        read `pinned`) all stay green.
  M-4-log-attribution   combat.mjs's militia event is mislabelled attackerKind "city" -> arm d
                        ONLY: the seat reads attackerKind/pieceId/note/targetSide to tell the
                        city's shot from a unit's, and the kind no longer says militia. The
                        amount (arm a), the kill (arm b) and the pin veto (arm c) survive.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output,
because a battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and
exits 1 with one ARMFAIL line per failed assertion. No server, no store, no browser.

Usage:  python3 web/test/mutants/pb936_militia_defence_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb936_militia_defence_mutants", env_prefix="PB936")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb936_militia_defence.mjs"
COMBAT = "web/server/combat.mjs"

# The amount selection, 8-space indented inside the militia arm - the one place the two-value
# table (owned 2 / unowned 20) is read by code. One occurrence in combat.mjs.
AMOUNT = "const amount = neutral ? combat.militiaNeutralDamage : combat.militiaDamage;"

# The doom add, 8-space indented - the line that puts a militia-killed unit on the removal walk.
# One occurrence.
DOOM = "if (militia.dead) doomed.add(piece.id);"

# militiaPinWrite's neutral branch, 2-space indented - the veto that keeps an unowned site from
# pinning its squatter (PB-357). One occurrence.
PIN_VETO = "if (neutral) return null;"

# The militia event's attackerKind, 10-space indented - the field the log seat reads to tell the
# city's shot from a unit's. One occurrence.
ATTRIB = 'attackerKind: "militia",'

MUTANTS = [
    (
        "M-1-neutral-flat", COMBAT, AMOUNT,
        "const amount = combat.militiaDamage; // MUTANT M-1: the unowned site pays the owned rate",
        ["a", "b"],
    ),
    (
        "M-2-kill-off", COMBAT, DOOM,
        "if (false && militia.dead) doomed.add(piece.id); // MUTANT M-2: the militia kill never dooms",
        ["b"],
    ),
    (
        "M-3-neutral-pin", COMBAT, PIN_VETO,
        'if (neutral) return "set"; // MUTANT M-3: an unowned site pins the squatter',
        ["c"],
    ),
    (
        "M-4-log-attribution", COMBAT, ATTRIB,
        'attackerKind: "city", // MUTANT M-4: the log misattributes the city\'s shot',
        ["d"],
    ),
]

DRIVER = """\
// PB-936 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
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
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb936-web-data-"))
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
    return re.findall(r"ARMFAIL pb936 arm ([a-d])", out)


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
    print("\nPB936_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())