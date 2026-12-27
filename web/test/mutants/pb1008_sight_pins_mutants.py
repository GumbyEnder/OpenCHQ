#!/usr/bin/env python3
"""PB-1008 mutant battery - the four suite-only sight pins must still grade after the standalone fix.

PB-1007 honest-list item 2 / frodo #19768 section 3: four pins crashed standalone under _only.mjs
because the bare {} census ctx lacks the members their arms read. The mechanism splits in two, and
this battery grades the fix for BOTH seams:

  Seam C (ctx-shape): pb593_sub_visibility, pb452a_carrier, sight read ctx.fail / ctx.config
  in-process - their missing member is fail/config, NOT the URL ("give them ctx.base" would leave
  3 of 4 red). PB-1008 hands a pin that declares `requiresCtx` run.mjs's makeContext with an empty
  base/port (the PB-417 shape run-one-node.mjs uses), behind the PB-908 pid-scoped OPENCHQ_WEB_DATA
  guard set before the import. No server: nothing here touches the wire.

  Seam W (wire): pb152_opponent_view fetches ctx.base + "/app.js" against the suite's live server -
  its missing member IS the URL. PB-1008 declares `requiresWire` on it and adopts the PB-1007
  runWireNodeStandalone seam; no second server path. The remaining arms are in-process and carry
  their own local fail, so the wire ctx changes nothing for them.

Each mutant restores a plausible defect in the seam the pin grades and the pin must go red naming
that defect - through BOTH the standalone census driver and the in-suite runNodeTests ctx, with the
SAME arm in both legs. Every anchor occurs exactly once at base 197c859 (verified before writing
this row; re-verified by the probe at /mnt/nas/host-ops/openchq/pb1008/probe-6d5db7f.txt):

  M-1 (sight-disc-exclusive)  rules.mjs insideSight compares the wrapped dist2 with `<` instead of
                              `<=`: the piece at exactly the class radius is no longer seen
  M-2 (carrier-class-shift)   rules.mjs sightRadius2 reads class 3's radius for a class-4 carrier:
                              the carrier viewer is no longer 37 dist2
  M-3 (sub-door-open)         view.mjs liveSight's stationary-submarine door never fires: a still
                              sub inside the radar leaks into the seat view (p.12)
  M-4 (opponent-purse)        dialogs.mjs economyModel grows a cash field on the opponent block:
                              the model invents a purse the payload never carried (MANUAL p.27 ???)

Pins:   pb152_opponent_view.mjs, pb593_sub_visibility.mjs, pb452a_carrier.mjs, sight.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
              (no extract on this leg -> the runNodeTests-only branch, the same ctx the suite passes)
Usage:  python3 web/test/mutants/pb1008_sight_pins_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is restored
byte-for-byte with the product file's md5 before==after printed on its own line; neither leg sets
OPENCHQ_DATA, so the pins grade on the server's bundled board and the real account database is never
opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1008_sight_pins_mutants", env_prefix="PB1008")

PINS = ["pb152_opponent_view.mjs", "pb593_sub_visibility.mjs", "pb452a_carrier.mjs", "sight.mjs"]
RULES_REL = "web/server/rules.mjs"
VIEW_REL = "web/server/view.mjs"
DIALOGS_REL = "web/public/dialogs.mjs"

# Each anchor occurs exactly once at base 197c859 (verified before writing this row).
SIGHT_OLD = 'return distance2(from, to) <= r2;'
SIGHT_NEW = 'return distance2(from, to) < r2; // MUTANT M-1: the sight disc is exclusive at the radius'
CLASS_OLD = 'return classes[cls];'
CLASS_NEW = 'return classes[cls === 4 ? 3 : cls]; // MUTANT M-2: a class-4 carrier reads class 3'
SUB_OLD = 'if (unit.kind === "submarine" && !movedThisRound(unit, match) && !unit.fighting'
SUB_NEW = 'if (unit.kind === "submarine" && false && !unit.fighting'
FOE_OLD = 'opponent: foe ? { income: foe, held: heldSites(room, enemy) } : null,'
FOE_NEW = 'opponent: foe ? { income: foe, held: heldSites(room, enemy), cash: 0 } : null, // MUTANT M-4'

# (name, product file, old anchor, new text, graded pin, expected red arm - the pin's own message)
MUTANTS = [
    ("M-1-sight-disc-exclusive", RULES_REL, SIGHT_OLD, SIGHT_NEW, "sight.mjs",
     "sight: enemy at exactly the class-0 radius across the X seam - red:edge is missing from the view"),
    ("M-2-carrier-class-shift", RULES_REL, CLASS_OLD, CLASS_NEW, "pb452a_carrier.mjs",
     "pb452a: a carrier viewer is not class 4 (37 dist2)"),
    ("M-3-sub-door-open", VIEW_REL, SUB_OLD, SUB_NEW, "pb593_sub_visibility.mjs",
     "pb593: (a) a stationary submarine inside blue's radar leaked into blue's view "
     "(p.12: stationary subs can't be spotted on radar)"),
    ("M-4-opponent-purse", DIALOGS_REL, FOE_OLD, FOE_NEW, "pb152_opponent_view.mjs",
     "the dialog model invented an opponent purse"),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the bundled board is used and the
    real account database is never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    return proc.returncode, proc.stdout


def run_standalone(pin):
    return run_leg(["node", "web/test/nodes/_only.mjs", pin], {})


def run_in_suite(pin):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})


def standalone_arms(out):
    """The arm labels in one standalone leg. The arm rides an uncaught `Error: <msg>` on stderr
    (merged here); every fail path in the four pins throws, so the first failure is the only arm."""
    return sorted(set(m.group(1) for m in re.finditer(r"^Error: (.+)$", out, re.M)))


def insuite_arms(out):
    """The arm labels in one in-suite leg. The arm rides the summary's
    `failed: <pin> — <msg>` line (em dash); the `node test failed:` line repeats the same msg and
    the `1 failed` tally line carries no arm, so only the summary line is read."""
    return sorted(set(m.group(1) for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M)))


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT file.
    refuse_self_mutation("pb1008_sight_pins_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - all four pins green through both legs on the clean tree, no arms.
    m0_bodies = []
    m0_ok = True
    for pin in PINS:
        s_rc, s_out = run_standalone(pin)
        i_rc, i_out = run_in_suite(pin)
        s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
        leg_ok = s_rc == 0 and i_rc == 0 and not s_arms and not i_arms
        m0_ok = m0_ok and leg_ok
        m0_bodies.append("%s standalone rc=%s arms=%s\n%s in-suite rc=%s arms=%s\n%s"
                         % (pin, s_rc, s_arms, s_out, i_rc, i_arms, i_out))
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "\n".join(m0_bodies)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, pin, want_arm in MUTANTS:
        target = WT / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = hashlib.md5(target.read_bytes()).hexdigest()
        try:
            s_rc, s_out = run_standalone(pin)
            i_rc, i_out = run_in_suite(pin)
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
        standalone_red = s_rc != 0 and s_arms == [want_arm]
        insuite_red = i_rc != 0 and i_arms == [want_arm]
        same_arm = s_arms == i_arms
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        if standalone_red and insuite_red and same_arm and restored and before == after and not drift:
            verdict = "PASS(red both legs) | " + md5_line
        else:
            reasons = []
            if not standalone_red:
                reasons.append("standalone not red on the arm (rc=%s arms=%s)" % (s_rc, s_arms))
            if not insuite_red:
                reasons.append("in-suite not red on the arm (rc=%s arms=%s)" % (i_rc, i_arms))
            if not same_arm:
                reasons.append("arm sets differ: standalone=%s in-suite=%s" % (s_arms, i_arms))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc,
                     "standalone rc=%s\n%s\nin-suite rc=%s\n%s" % (s_rc, s_out, i_rc, i_out)))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1008_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-26s %s" % (row_name, verdict.split(" | ")[0]))
        print("    " + verdict.split(" | ", 1)[1] if " | " in verdict else "")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())