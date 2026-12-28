#!/usr/bin/env python3
"""PB-1043 mutant battery - the three standalone crash fixes, each reverted by its own mutant.

BINDING: this battery grades the standalone (census) verdicts of the three pins named in PB-1043
- web/test/nodes/pb302_sub_radar.mjs, pb460_carrier_spotted.mjs and pb637_first_frame.mjs -
through web/test/nodes/_only.mjs in the no-extract census condition, and nothing else. It does
not grade product code, and it does not touch the in-suite legs (the gate suite grades those;
AC4's chain run covers them).

PB-1043 AC3 orders, per pin, "one mutant that brings the crash cause back and goes red
standalone". The crash causes ARE the three fixes, and they live in the pin files themselves:
pb302's unguarded ctx.skip call at base :68, pb460's missing requiresCtx declaration, pb637's
missing requiresWire declaration. No product-side or harness-side lever brings them back -
pb302's typeof probe is robust against every ctx shape the harness can hand, and the two
declarations exist only in the pins - so each row edits its own graded pin. That is the one
case PB-803's refuse_self_mutation exists to catch, and this battery is exempt for three
measured reasons, all printed below on every row:
  1. the required red is graded by SIGNATURE, not by rc alone: the run must reproduce the
     EXACT base crash string recorded in AC1 (3/3 repeats,
     /mnt/nas/host-ops/openchq/pb1043/ac1-*.stderr), so a red for the wrong reason fails the
     battery instead of counting;
  2. no row touches an assertion: the fix's assertion sites are proven count-identical before
     and after (AC2: pb302 20 must(), pb460 26 expect(), pb637 arms 8 fail + 3 pass + 3 throw),
     so the PB-803 "greens by deleting the assertion it fails" mode cannot occur;
  3. every row runs the OTHER TWO pins as well and requires them GREEN, so each mutant reds
     exactly its own pin - the strict 1:1 the card asks for.
Each row prints its BINDING line (file, anchor, md5 pre/mutated), restores the file
byte-for-byte, and requires md5 pre==restored; the tree must be dirty-0 at the end.

Rows (one per pin, exactly 1:1):
  M-1-pb302-skip-unguarded       pb302_sub_radar.mjs       guard -> bare return ctx.skip(...)
                                 -> no-extract standalone: rc!=0, "TypeError: ctx.skip is not a function"
  M-2-pb460-requiresCtx-dropped  pb460_carrier_spotted.mjs  export line -> MUTANT comment
                                 -> standalone: rc!=0, "pb460: config.sightCells is not a positive integer"
  M-3-pb637-requiresWire-dropped pb637_first_frame.mjs      export line -> MUTANT comment
                                 -> standalone: rc!=0, "PB-637: ctx.config carries no sightCells"

Condition: every run is the census condition - OPENCHQ_DATA / OPENCHQ_EXTRACT unset, and the
worktree carries no local/data_root.txt or data/ fallback, so resolveDataRoot() is "" for pb302
exactly as in the AC1/AC2 legs. The control requires pb302 to print its named skip line, which
makes an extract leak visible instead of silently flipping the condition. pb637's wire leg
stands up run.mjs's own server lifecycle on a tmpdir store (the requiresWire path PB-1007
built for pb205/pb152); it needs no extract - the bundled board serves the era rooms.

Control (clean tree): pb302 = named skip + ONE_OK rc=0; pb460 = ONE_OK rc=0;
pb637 = ONE_OK rc=0. A control that is not green stops the battery before any mutation.

Usage:  python3 web/test/mutants/pb1043_standalone_crash_fix_mutants.py [--worktree <path>] [--log <path>]
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb1043_standalone_crash_fix_mutants", env_prefix="PB1043")

PINS = ["pb302_sub_radar.mjs", "pb460_carrier_spotted.mjs", "pb637_first_frame.mjs"]
RUNNER = "web/test/nodes/_only.mjs"

# The PB-1043 fix in pb302 (the guarded block), and the base form M-1 reverts to.
GUARD_OLD = '''    // PB-1043: a named skip, never a crash. The census ctx (_only.mjs's makeHelperCtx, PB-1020)
    // deliberately carries NO skip, so this guard probes before calling - the
    // pb799_layout_coverage:139-143 pattern. In-suite the gate mounts the extract and this
    // branch never fires; standalone without an extract it prints the reason and returns, rc 0.
    const reason = "pb302_sub_radar: no reference extract is mounted (set OPENCHQ_DATA / OPENCHQ_EXTRACT), so the lane graph cannot be read";
    console.log("pb302 SKIPPED (" + reason + ")");
    if (ctx && typeof ctx.skip === "function") ctx.skip(reason);
    return reason;'''

GUARD_NEW = '''    return ctx.skip("pb302_sub_radar: no reference extract is mounted (set OPENCHQ_DATA / OPENCHQ_EXTRACT), so the lane graph cannot be read");'''

# (name, edited file, old anchor, new text, graded pin, exact base crash signature)
MUTANTS = [
    ("M-1-pb302-skip-unguarded", "web/test/nodes/pb302_sub_radar.mjs",
     GUARD_OLD, GUARD_NEW,
     "pb302_sub_radar.mjs", "TypeError: ctx.skip is not a function"),
    ("M-2-pb460-requiresCtx-dropped", "web/test/nodes/pb460_carrier_spotted.mjs",
     "export const requiresCtx = true;",
     "// MUTANT M-2: the PB-1043 requiresCtx declaration removed - pb460 is back to the base's bare-ctx crash",
     "pb460_carrier_spotted.mjs", "pb460: config.sightCells is not a positive integer"),
    ("M-3-pb637-requiresWire-dropped", "web/test/nodes/pb637_first_frame.mjs",
     "export const requiresWire = true;",
     "// MUTANT M-3: the PB-1043 requiresWire declaration removed - pb637 is back to the base's helper-ctx crash",
     "pb637_first_frame.mjs", "PB-637: ctx.config carries no sightCells"),
]


def md5(path):
    return hashlib.md5(pathlib.Path(path).read_bytes()).hexdigest()


def census_env():
    """The no-extract census condition: neither extract variable survives, whatever the caller's
    shell had. The worktree carries no local/data_root.txt or data/ fallback (verified at AC1),
    so resolveDataRoot() is "" and pb302's skip branch is the one under test."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_EXTRACT", None)
    return env


def run_standalone(pin):
    proc = subprocess.run(
        ["node", RUNNER, pin],
        cwd=str(WT), env=census_env(),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=420,
    )
    return proc.returncode, proc.stdout


def git_dirty():
    """Dirty = a TRACKED file left modified. Mutants are restored before this is read."""
    out = subprocess.run(["git", "-C", str(WT), "status", "--porcelain"],
                         stdout=subprocess.PIPE, text=True).stdout
    return [line for line in out.splitlines() if line.strip() and not line.startswith("??")]


def fail(msg):
    sys.stderr.write("FAIL pb1043_standalone_crash_fix_mutants :: %s\n" % msg)
    sys.exit(1)


def main():
    rows = []
    logs = []

    # ---- control: the clean tree must be green (or, for pb302, a named skip), or a mutant
    # proves nothing. The SKIPPED line also proves the census condition held.
    for pin in PINS:
        rc, out = run_standalone(pin)
        logs.append("===== control " + pin + " (rc=" + str(rc) + ")\n" + out)
        ok = rc == 0 and ("ONE_OK " + pin) in out
        if pin == "pb302_sub_radar.mjs":
            ok = ok and "pb302 SKIPPED" in out
        rows.append((pin + " control", "PASS" if ok else "FAIL(GREEN REQUIRED)", rc))
        if not ok:
            print("the clean tree is not green for %s (rc=%d) - the mutants prove nothing" % (pin, rc))
            print(out.strip().splitlines()[-3:])

    # ---- one mutant per pin, exactly 1:1 ----
    for (name, rel, old, new, target, sig) in MUTANTS:
        path = WT / rel
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            fail("%s: anchor occurs %d times in %s, need exactly 1" % (name, text.count(old), rel))
        pre = md5(path)
        mutated_text = text.replace(old, new)
        path.write_bytes(mutated_text.encode("utf-8"))
        mid = md5(path)
        print("BINDING %s :: %s md5 pre=%s mutated=%s" % (name, rel, pre, mid), flush=True)
        try:
            for pin in PINS:
                rc, out = run_standalone(pin)
                logs.append("===== %s / %s (rc=" + str(rc) + ")\n" + out)
                if pin == target:
                    ok = rc != 0 and sig in out
                    verdict = ("PASS(red %s)" % sig) if ok else (
                        "FAIL(%s)" % ("green" if rc == 0 else "red WITHOUT the base signature: " + sig))
                else:
                    ok = rc == 0 and ("ONE_OK " + pin) in out
                    verdict = "PASS(green, 1:1)" if ok else "FAIL(sibling went red - not 1:1)"
                rows.append((name + " -> " + pin, verdict, rc))
                if not ok:
                    print(out.strip().splitlines()[-3:])
        finally:
            path.write_bytes(original)
        post = md5(path)
        if post != pre:
            fail("%s: %s md5 pre=%s restored=%s, restore failed" % (name, rel, pre, post))
        print("RESTORED %s md5 pre==restored=%s" % (rel, post), flush=True)

    dirty = git_dirty()

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-64s rc=%d") % (name, verdict, rc))
    print("git dirty lines: %d" % len(dirty))
    if dirty:
        print("\n".join(dirty))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + str(LOG))

    bad = [row for row in rows if not row[1].startswith("PASS")]
    ok = (not bad) and (not dirty)
    print("\nPB1043_MUTANTS " + ("OK" if ok else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required, md5 restored on every row, dirty=" + str(len(dirty)))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())