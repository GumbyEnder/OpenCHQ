#!/usr/bin/env python3
"""PB-1064 mutant battery - switch-back era defaults on the served page.

PB-1064's subject is the page's switch-back re-apply, graded per served era. PB-1060 arm (b)
drove the NO OPPONENT -> level transition for 1942 only (tests/e2e/pb1060-...-live.mjs arm (b):
era 1942, served default 30). The lobby serves five eras - index.html:211-217 and main.mjs:375
both list 1918/1942/1986/2023/9999 - and applyHandicap reads the served default per era
(app.js:5991, defaults[String(eraSelect.value)]). This battery reds the era rows PB-1060 added
to the same page leg for every served era other than 1942: one row per era, arm token "e<era>",
disjoint from the a/b/c tokens the pb1060 battery grades, so the two batteries never redden each
other's declared sets. The API numbers themselves are already pinned by web/test/nodes/
start_money.mjs criterion 5 (10/30/50/600/150); this battery does not re-pin them as new teeth.

Arms (the page leg's marks carry the era in every line, so the red set is exact; the battery
matches rc != 0 AND the red set exactly the declared set, matched by the arm's own token in the
leg's own FAIL lines):
  e1918  NO OPPONENT leaves the money EMPTY and DISABLED; switching back RE-ENABLES it at the
         served default (1918 -> 10); the launch carries the same number.
  e1986  same, 1986 -> 50.
  e2023  same, 2023 -> 600.
  e9999  same, 9999 -> 150. The Concealed era's default is a stand-in in the config sources
         (read off the setup dialog, never reached the war room); the row grades the engine's
         current served value and claims nothing about the original.
  b      1942's control row is pb1060's arm (b), NOT re-graded here - it is measured as a shared
         door (see below).

Seven mutants - M-1/M-2/M-3 the card's shared doors (kept unchanged, flags as measured),
M-4..M-7 the per-era 1:1 doors PM #20351 required - control green on the tip leg first, and
the EXACT arm set each one must red (measured, not assumed):
  M-1 apply-handicap-early-return   app.js applyHandicap gains a return before any write
                                    -> every era row reds (the field stays EMPTY and DISABLED
                                    after switch-back), each row naming its own era. pb1060 arm
                                    (b) reds too - shared door, measured below. Set: all four.
  M-2 lookup-forced-to-1942-value   app.js:5991 the per-era lookup forced to 1942's value
                                    -> every era row whose served default is not 30 reds. The
                                    card predicted 1918 stays green; 1918's served default is 10,
                                    so the row reds - measured, and the honest list carries the
                                    correction. 1942's control arm (b) stays GREEN (its value is
                                    30 either way) - the "not one mark wearing five labels" proof
                                    rides on the control row. Set: all four.
  M-3 switch-back-reapply-call-removed   app.js:5984 the applyHandicap() call removed
                                    -> the field stays EMPTY after switch-back; every era row reds
                                    on the empty-field clause (the leg's detail names it). Set:
                                    all four.
  M-4 era-1918-lookup-forced      app.js:5991 the per-era lookup gated to era 1918 ONLY and
                                    forced to 1942's value -> EXACTLY the e1918 row reds (the
                                    field shows 30, expected 10; the launch carries 30, expected
                                    10); e1986/e2023/e9999 and the 1942 control stay green.
                                    Set: e1918.
  M-5 era-1986-lookup-forced      the same lookup gated to era 1986 ONLY -> EXACTLY e1986 reds
                                    (field shows 30, expected 50). Set: e1986.
  M-6 era-2023-lookup-forced      the same lookup gated to era 2023 ONLY -> EXACTLY e2023 reds
                                    (field shows 30, expected 600). Set: e2023.
  M-7 era-9999-lookup-forced      the same lookup gated to era 9999 ONLY -> EXACTLY e9999 reds
                                    (field shows 30, expected 150). Set: e9999.
  M-4..M-7 leave the pb1060 a/b/c arms green (measured): each gates on an era other than 1942,
  so the control row's own lookup is untouched. One mutant per era arm, 1:1, per the card and
  PM #20351 - M-1..M-3 remain the shared-door set, unchanged.

Shared doors, measured and flagged per PB-1037 / PM ruling #20081 (the probes print the
measurement; they do not gate the battery - the battery grades PB-1064's own rows):
  * pb1060 arm (b): the same switch-back surface (app.js:5984 -> :5987-6003). Under M-1 and M-3
    arm (b) reds as well - measured off the battery's own page-leg runs (a/b/c tokens parsed but
    never graded). Under M-2 arm (b) stays green: 1942's value is 30 either way.
  * pb312 (tests/e2e/pb312-no-opponent.mjs): grades the NO OPPONENT DISABLE (app.js:5979) and the
    launch, neither of which these three mutants touch. Each mutant runs the pb312 leg: GREEN is
    the expected measurement (no shared door); a RED would be flagged as a shared door.

Labels: every arm carries the card's "remake characterization; opponent money defaults not
confirmed from the exe" (manual p.17 gives no default; the per-era spinner defaults are remake
values - config sources carry the PB-265 captures for 1918/1986/2023 and a labelled stand-in for
9999). No ledger marker literal is written in this file or in the leg: the ledger census is
untouched (the sweep pair must read STALE=0 and reconciles True at base and tip).

Pins:   (none graded - the seven mutants are page-side app.js mutations; the node pins grade
         server-side doors these mutants do not touch)
  page:       tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs (the extended leg)
  probe:      tests/e2e/pb312-no-opponent.mjs (shared-door measurement only)
Usage:  python3 web/test/mutants/pb1064_switchback_era_defaults_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line; the page
legs run the product's own server over a throwaway data dir and stub nothing.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1064_switchback_era_defaults_mutants", env_prefix="PB1064")

LEG = "tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs"
PB312_LEG = "tests/e2e/pb312-no-opponent.mjs"

APP_REL = "web/public/app.js"
ONE_OK_LINE = "ONE_OK pb1060-no-opponent-handicap-empty-value-live.mjs"

# Each anchor occurs exactly once at base d70cc4fb (verified before writing these rows).
M1_OLD = """function applyHandicap() {
  if (!setupTable || !eraSelect || !handicapInput) return;"""
M1_NEW = """function applyHandicap() {
  if (!setupTable || !eraSelect || !handicapInput) return;
  return; // MUTANT M-1: returns before any write"""
M2_OLD = "  const value = defaults[String(eraSelect.value)];"
M2_NEW = "  const value = defaults[\"1942\"]; // MUTANT M-2: 1942's value for every era"
M3_OLD = """    return;
  }
  applyHandicap();
}"""
M3_NEW = """    return;
  }
  /* MUTANT M-3: the switch-back re-apply call is removed */
}"""

# M-4..M-7 (PM #20351, the card's 1:1 per-arm doors): the SAME per-era lookup line as M-2
# (unique at base and tip - counted before writing), gated so ONLY the named era's lookup is
# forced to 1942's value; the other three era rows and the 1942 control keep the served
# defaults, so each mutant reds exactly its own era row.
M4_NEW = """  const value = String(eraSelect.value) === "1918"
    ? defaults["1942"] : defaults[String(eraSelect.value)]; // MUTANT M-4: 1942's value for 1918 only"""
M5_NEW = """  const value = String(eraSelect.value) === "1986"
    ? defaults["1942"] : defaults[String(eraSelect.value)]; // MUTANT M-5: 1942's value for 1986 only"""
M6_NEW = """  const value = String(eraSelect.value) === "2023"
    ? defaults["1942"] : defaults[String(eraSelect.value)]; // MUTANT M-6: 1942's value for 2023 only"""
M7_NEW = """  const value = String(eraSelect.value) === "9999"
    ? defaults["1942"] : defaults[String(eraSelect.value)]; // MUTANT M-7: 1942's value for 9999 only"""

# (name, product file, old anchor, new text, era arms wanted)
MUTANTS = [
    ("M-1-apply-handicap-early-return", APP_REL, M1_OLD, M1_NEW,
     ["e1918", "e1986", "e2023", "e9999"]),
    ("M-2-lookup-forced-to-1942-value", APP_REL, M2_OLD, M2_NEW,
     ["e1918", "e1986", "e2023", "e9999"]),
    ("M-3-switch-back-reapply-call-removed", APP_REL, M3_OLD, M3_NEW,
     ["e1918", "e1986", "e2023", "e9999"]),
    ("M-4-era-1918-lookup-forced", APP_REL, M2_OLD, M4_NEW, ["e1918"]),
    ("M-5-era-1986-lookup-forced", APP_REL, M2_OLD, M5_NEW, ["e1986"]),
    ("M-6-era-2023-lookup-forced", APP_REL, M2_OLD, M6_NEW, ["e2023"]),
    ("M-7-era-9999-lookup-forced", APP_REL, M2_OLD, M7_NEW, ["e9999"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so no real account store is opened;
    the page legs start their own server over a throwaway data dir."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_page(out_dir):
    return run_leg(["node", LEG, "--out=" + out_dir], {}, timeout=600)


def run_pb312(out_dir):
    return run_leg(["node", PB312_LEG, "--out=" + out_dir], {}, timeout=600)


def era_arms(out):
    """The e<era> arm tokens of one page-leg run, off its own FAIL lines: 'FAIL (e1918) ...'."""
    arms = []
    for m in re.finditer(r"^FAIL \((e[0-9]{4})\)", out, re.M):
        arms.append(m.group(1))
    return sorted(set(arms))


def pb1060_arms(out):
    """The a/b/c arm tokens of one page-leg run - the SHARED-DOOR measurement, never graded here."""
    arms = []
    for m in re.finditer(r"^FAIL \(([abc])\)", out, re.M):
        arms.append(m.group(1))
    return sorted(set(arms))


def passed_count(out):
    m = re.search(r"pb1060 page leg: (\d+) passed / (\d+) failed", out)
    return (int(m.group(1)), int(m.group(2))) if m else (None, None)


def mutate(rel, old, new):
    """Apply one mutant; return (path, original bytes, before md5, mutated md5) or None when the
    anchor does not occur exactly once."""
    target = WT / rel
    original = target.read_bytes()
    before = hashlib.md5(original).hexdigest()
    text = original.decode("utf-8")
    if text.count(old) != 1:
        return None, original, before, None
    target.write_bytes(text.replace(old, new).encode("utf-8"))
    return target, original, before, hashlib.md5(target.read_bytes()).hexdigest()


def restore(target, original):
    target.write_bytes(original)
    return target.read_bytes() == original


def main():
    # PB-803: no row may edit a node it grades. This battery grades no node; the guard runs with
    # an empty graded list so the contract stays uniform across batteries.
    refuse_self_mutation("pb1064_switchback_era_defaults_mutants", [], MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    shared = []

    # M0: the control - the extended leg green on the clean tree, ONE_OK, and the pb312 probe
    # baseline green (a RED under a mutant is only attributable to the mutant against a green
    # clean tree).
    out_dir = tempfile.mkdtemp(prefix="pb1064-page-m0-")
    m0_rc, m0_out = run_page(out_dir)
    m0_arms, m0_shared = era_arms(m0_out), pb1060_arms(m0_out)
    m0_passed, m0_failed = passed_count(m0_out)
    m0_ok = (m0_rc == 0 and not m0_arms and not m0_shared
             and ONE_OK_LINE in m0_out and m0_failed == 0)
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "page rc=%s arms=%s shared=%s passed=%s failed=%s\n%s"
                 % (m0_rc, m0_arms, m0_shared, m0_passed, m0_failed, m0_out)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    pb312_dir = tempfile.mkdtemp(prefix="pb1064-pb312-m0-")
    pb312_rc, pb312_out = run_pb312(pb312_dir)
    print("probe baseline: %s on the clean tree: rc=%s %s"
          % (PB312_LEG, pb312_rc, "GREEN" if pb312_rc == 0 else "RED"), flush=True)
    if pb312_rc != 0:
        shared.append("pb312 leg is RED on the clean tree (rc=%s) - mutant probes are not "
                      "attributable until it is green" % pb312_rc)

    for name, rel, old, new, want in MUTANTS:
        target, original, before, mutated_md5 = mutate(rel, old, new)
        if target is None:
            rows.append((name, "FAIL(the anchor occurs %d times)" % original.decode("utf-8").count(old),
                         None, ""))
            continue
        out_dir = tempfile.mkdtemp(prefix="pb1064-page-" + name + "-")
        try:
            rc, out = run_page(out_dir)
        finally:
            restored = restore(target, original)
            after = hashlib.md5(target.read_bytes()).hexdigest()
        arms, other = era_arms(out), pb1060_arms(out)
        want_s = sorted(set(want))
        page_red = (rc != 0 and arms == want_s)
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        # The shared-door measurement: pb1060's a/b/c tokens off the SAME run, reported not graded.
        if other:
            shared.append("%s also reds pb1060 arm(s) %s - the same switch-back surface "
                          "(app.js:5984 -> :5987-6003), flagged per #20081" % (name, "+".join(other)))
        else:
            shared.append("%s leaves pb1060 arm(s) green (measured) - the 1942 control row's value "
                          "is 30 either way" % name if name.startswith("M-2") else
                          "%s leaves pb1060 arm(s) green (measured)" % name)
        if page_red and restored and before == after and dirty_set() == baseline:
            verdict = "PASS(red %s) | " % "+".join(arms) + md5_line
        else:
            reasons = []
            if not page_red:
                reasons.append("page not as declared (rc=%s arms=%s want %s)" % (rc, arms, want_s))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if dirty_set() != baseline:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, rc, "page rc=%s arms=%s shared=%s\n%s" % (rc, arms, other, out)))

        # The pb312 shared-door probe: GREEN expected (the mutants do not touch the disable or the
        # launch); a RED would be a shared door, flagged not hidden.
        pb312_dir = tempfile.mkdtemp(prefix="pb1064-pb312-" + name + "-")
        p_target, p_original, p_before, _ = mutate(rel, old, new)
        if p_target is not None:
            try:
                pr_rc, pr_out = run_pb312(pb312_dir)
            finally:
                restore(p_target, p_original)
            got = "GREEN" if pr_rc == 0 else "RED"
            first = ""
            for line in pr_out.splitlines():
                if line.startswith("FAIL"):
                    first = line.strip()[:220]
                    break
            print("probe: %s under %s: rc=%s %s (expected GREEN)%s"
                  % (PB312_LEG, name, pr_rc, got, (" - " + first) if first else ""), flush=True)
            if got == "RED":
                shared.append("%s under %s: SHARED DOOR with pb312 (the same product surface), "
                              "flagged per #20081" % (PB312_LEG, name))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1064_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-38s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    if shared:
        print("shared doors (measured, per PB-1037 / PM ruling #20081):")
        for line in shared:
            print("    " + line)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())