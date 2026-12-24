#!/usr/bin/env python3
"""PB-938 mutant battery - break the satellite reveal scope, and the pin must red.

PB-938's subject is seam (c) of the card: what a satellite pass exposes, and what it never
exposes (Manual p.29). The AC1 survey on base 212b78d2 found seams (a) (fog absence) and (b)
(submarine stealth) fully pinned, and THREE open lines inside seam (c):

  * tickSatellites' KILLER branch (satellite.mjs:533-537) `continue`s BEFORE revealFrom - "No
    scan, no fuel rule: one job, and it is over when it arrives." No arm anywhere proves the
    killer never scans (pb377 grades the lifecycle, pb869 the recon edges, pb404 the attribution,
    pb224_ac3* the stamp/lifetime/fuel); arm 2 pins the absence.
  * seenReason's stamp branch (view.mjs:403-407) answers AFTER the peace block, so the satellite
    reveal crosses the peace gate like the intel bar. pb857 pins only the intel half of the
    crossing; arm 4 pins the satellite half on the wire.
  * The per-round radius re-read (satellite.mjs:538-540, "a satellite bought under an older number
    does not keep a stale one forever") - no arm reads sat.radius after a tick; arm 3 pins it.

Three mutants, and the arms each one must red, as measured on this pin (a bare sky of pb869's
shape for arms 1-3, pb857's coldWar1986 for arm 4):

  M-1-killer-scans          satellite.mjs drops the KILLER branch's `continue`, so a flying killer
                            falls through to revealFrom -> arm 2 ONLY. The killer flies its step
                            (arm 2's first assertion stays green), stamps the tank under it and
                            emits the satellite event (arm 2's stamp + no-event assertions red);
                            arms 1/3/4 carry no killer and stay green.
  M-2-peace-hides-satellite view.mjs gates the satellite stamp behind the peace window, so the
                            reveal stops crossing the gate -> arm 4 ONLY. The tick still stamps
                            (arm 4's stamp assertion stays green) but the wire drops the enemy
                            (arm 4's wire assertion reds); arms 1-3 never read seenReason/forSeat
                            under peace and stay green.
  M-3-stale-radius          satellite.mjs drops the per-round `sat.radius = cfg.scanRadius`
                            re-read, so a stale record keeps its old number -> arm 3 ONLY. The
                            reveal itself reads the config directly and still lands (arm 3's
                            stamp + event assertions stay green); arms 1/2/4 never read the
                            record's radius field and stay green.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output, because
a battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and exits 1
with one ARMFAIL line per failed assertion. No server, no store, no browser.

Evidence: the mutated file's md5 is transcribed before and after every mutant and the restore must
be byte-identical (the card's md5 proof); the worktree's dirty set must not move (dirty=0).

Usage:  python3 web/test/mutants/pb938_satellite_reveal_scope_mutants.py [--worktree <path>] [--log <path>]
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

WT, LOG = battery("pb938_satellite_reveal_scope_mutants", env_prefix="PB938")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb938_satellite_reveal_scope.mjs"
SATELLITE = "web/server/satellite.mjs"
VIEW = "web/server/view.mjs"

# The KILLER branch of tickSatellites (satellite.mjs:533-537), 4/6-space indented. The comment
# line makes the block unique - the bare `if (sat.kind === KILLER) {` also occurs at :440 - and
# no other text in the tree contains the comment (asserted below).
KILLER_BLOCK = (
    '    if (sat.kind === KILLER) {\n'
    '      // No scan, no fuel rule: one job, and it is over when it arrives.\n'
    '      if (!Array.isArray(sat.path) || sat.path.length === 0) bursting.push(sat);\n'
    '      continue;\n'
    '    }'
)
KILLER_BLOCK_MUTANT = (
    '    if (sat.kind === KILLER) {\n'
    '      // No scan, no fuel rule: one job, and it is over when it arrives.\n'
    '      if (!Array.isArray(sat.path) || sat.path.length === 0) bursting.push(sat);\n'
    '      // MUTANT M-1: the continue is gone - a flying killer falls through and scans.\n'
    '    }'
)

# seenReason's stamp return (view.mjs:407), 4-space indented, unique in its file (asserted).
# `peace` is in scope at the anchor (view.mjs:384, `const peace = peaceActive(match);`).
STAMP_RETURN = '    return unit.revealedBy === "satellite" ? "satellite" : "intel";'
STAMP_RETURN_MUTANT = (
    '    if (peace && unit.revealedBy === "satellite") return null; // MUTANT M-2: peace also hides the satellite reveal\n'
    '    return unit.revealedBy === "satellite" ? "satellite" : "intel";'
)

# The per-round radius re-read (satellite.mjs:540), 4-space indented, unique in its file (asserted).
RADIUS_LINE = '    sat.radius = cfg.scanRadius;'
RADIUS_LINE_MUTANT = (
    '    // MUTANT M-3: the per-round radius re-read is gone - a stale record keeps its old number.'
)

MUTANTS = [
    (
        "M-1-killer-scans", SATELLITE, KILLER_BLOCK, KILLER_BLOCK_MUTANT,
        ["2"],
    ),
    (
        "M-2-peace-hides-satellite", VIEW, STAMP_RETURN, STAMP_RETURN_MUTANT,
        ["4"],
    ),
    (
        "M-3-stale-radius", SATELLITE, RADIUS_LINE, RADIUS_LINE_MUTANT,
        ["3"],
    ),
]

DRIVER = """\
// PB-938 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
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
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb938-web-data-"))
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
    return re.findall(r"ARMFAIL pb938 arm (\d)", out)


def main():
    baseline = dirty_set()
    rows = []
    md5_rows = []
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
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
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
        md5_rows.append((rel, original_md5, mutated_md5,
                         hashlib.md5(target.read_bytes()).hexdigest(),
                         "identical" if restored and restored_md5 else "MOVED"))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows)
            + "\n\n=== MD5 PROOF (mutated file, before -> mutated -> restored)\n"
            + "\n".join("%s\n  before   %s\n  mutated  %s\n  restored %s  %s" % row for row in md5_rows)
            + "\n\ndirty set at finish: %d entries (baseline %d)\n" % (len(dirty_set()), len(baseline)))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    print("\nMD5 PROOF - mutated product files, transcribed from on-disk evidence:")
    for rel, before, mutated, restored, state in md5_rows:
        print("  %s\n    before %s\n    mutated %s\n    restored %s  (%s)" % (rel, before, mutated, restored, state))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB938_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())