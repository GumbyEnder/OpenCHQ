#!/usr/bin/env python3
"""PB-1056 mutant battery - the launch form's opponent-money spinner, served path.

PB-1056's subject is what the port does as coded at base d86af454 with the opponent's starting
money (Manual p.17): the form's per-era default comes from /api/setup handicap.defaults
(app.js applyHandicap, :5991/:5997), the control's min/max/step are APPLIED from the served spec
(app.js:5992-5994) over a static tag that happens to agree (index.html:235), an out-of-range
value is blocked twice - by the field's own constraint validation before the request leaves (the
(d1) door) and by the lobby's startBot range clause after (the (d2) door, lobby.mjs:1335-1341) -
and an accepted spinner is dealt to the OPPONENT's side only by openMatch (match.mjs:286-292,
:433-439). The browser is not shown the opponent's pool: the room frame publishes no such field
(frodo #20230's (c) ruling), so the deal is graded at the surfaces that exist - the door's
acceptance and openMatch's deal - in the node leg.

Arms (the node pin collects failures, so its red set is exact; the page leg's marks carry the
card arm in every line, so its red set is exact too):
  a  the page leg: the form's default for every served era equals /api/setup handicap.defaults
     (1918/1942/1986/2023 graded, 9999 taken for free - its 150 is the labelled stand-in, so the
     arm asserts agreement, not correctness), and the first paint opens on 1986 reading 50.
     The card's absent-value sub-arm has no live subject (no era null since 952d3016) and the
     no-opponent disable is pb312's - satisfied-by, cited not re-graded (frodo #20230).
  b  the page leg: the APPLIED attributes are the served spec, and the served spec is what the
     control re-applies - poison the attributes, run the page's own era-change re-apply, the
     served spec comes back. pb894:262-269 reads the STATIC tag, which happens to agree, so
     M-b reds this arm and leaves pb894 green: the proof (b) is new coverage (frodo #20230).
  C  the node leg (card arm (c), frodo's ruling): the door accepts 123 and seats the default
     opponent; the opened frame names no cash for the opponent's seat; openMatch at 123 deals
     the spinner to the opponent's side only (1942 and 2023), records it on the match, and the
     no-value contrast falls back to the era default. Label: "the browser is not shown the
     opponent's pool; the server publishes no such field".
  d1 the page leg: the served static tag carries the range, an out-of-range value fails the
     field's own validation, and submitting it opens no room.
  d2 the page leg: CRAFTED socket sends (window.__chq.send) of 1000 and -1 each reach the
     door, are refused by the lobby's own sentence (refusal, never a clamp - PM ruling #20234),
     and open no room.

Five mutants, one per arm, and the EXACT arm set each one must red (frodo #20230's predictions,
measured): the node leg runs through BOTH its legs (standalone _only.mjs and the in-suite
OPENCHQ_NODES_ONLY ctx) like pb1051's; the page leg runs once per mutant against the mutated
tree's own server and page. rc != 0 AND the red set exactly the declared set, matched by the
arm's own token in the leg's own failure lines.

  M-a form-default-literal       app.js:5997 writes a literal instead of spec.defaults[era]
                                 -> page a red; b/d1/d2 and the node leg green (the attributes
                                 and both doors are untouched). Set: a.
  M-b applied-spec-off           app.js:5992-5994 no-op -> page b red ONLY through the re-apply
                                 (the static tag happens to agree, so the first applied read
                                 stays green - measured); pb894 stays green (its arm reads the
                                 tag). Set: b.
  M-c spinner-value-ignored      match.mjs:289-291 ignores options.opponentPool -> node C red
                                 (the 123 deals fall back to the era default; the C5 contrast is
                                 unchanged because it IS the fallback path). Page leg green: the
                                 door refuses 1000 before any match exists, and no page arm
                                 reads a deal. Set: C.
  M-d1 tag-range-off             index.html:235 drops min/max -> page d1 red THROUGH THE SERVED-
                                 TAG mark only: the writer re-applies the spec, so the live
                                 page's validation and submit still block (measured, and the
                                 reason the static read is part of the arm). Set: d1.
  M-d2 door-range-off            lobby.mjs:1336 drops the range clause -> page d2 red (the
                                 crafted 1000 and -1 are accepted, a room opens, no sentence). d1 stays
                                 green: its submit never leaves the page for the door to accept
                                 - the two doors are independent (frodo #20230). Set: d2.

Shared doors, measured and flagged per PB-1037 / PM ruling #20081 (the probes below print the
measurement; they do not gate the battery - the battery grades PB-1056's own 1:1):
  * M-d1 also reds pb894's static-attribute arm - the served tag IS the bytes pb894 reads;
  * M-d2 also reds pb894's door-refusal arm - the range clause IS the one pb894 grades;
  * M-c  also reds start_money's spinner-0 deal and t032's 2023-300 deal - the deal seam is
    already pinned there (frodo #20230's census cites both); this card's C grades the door-to-
    deal path at a non-default served value and the frame's silence, which neither carries.

Labels: the defaults arms carry the card's "remake characterization; opponent money defaults not
confirmed from the exe" (Manual p.17 gives no default; the per-era defaults are remake values -
config sources carry the PB-265 captures for 1918/1986/2023 and a labelled stand-in for 9999).
The node arm carries frodo's (c) ruling label. No marker literal is written in this file or in
either leg: the ledger census is untouched (305 hits / 104 rows at base and tip).

Pins:   pb1056_opponent_spinner_deal.mjs          (node leg)
        tests/e2e/pb1056-launch-form-handicap-live.mjs  (page leg)
  standalone: node web/test/nodes/_only.mjs pb1056_opponent_spinner_deal.mjs
  in-suite:   OPENCHQ_NODES_ONLY=pb1056_opponent_spinner_deal.mjs node web/test/run.mjs
  page:       node tests/e2e/pb1056-launch-form-handicap-live.mjs [--out=<dir>]
Usage:  python3 web/test/mutants/pb1056_opponent_spinner_deal_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line; the
node legs never set OPENCHQ_DATA; the page leg runs the product's own server over a throwaway
data dir and stubs nothing.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1056_opponent_spinner_deal_mutants", env_prefix="PB1056")

PINS = ["pb1056_opponent_spinner_deal.mjs"]
LEG = "tests/e2e/pb1056-launch-form-handicap-live.mjs"

APP_REL = "web/public/app.js"
INDEX_REL = "web/public/index.html"
LOBBY_REL = "web/server/lobby.mjs"
MATCH_REL = "web/server/match.mjs"

# Each anchor occurs exactly once at base d86af454 (verified before writing these rows).
VALUE_OLD = '  handicapInput.value = hasSpinner ? String(value) : "";'
VALUE_OFF = '  handicapInput.value = "42"; // MUTANT M-a: a literal instead of the era\'s served default'
SPEC_OLD = """  handicapInput.min = String(Number.isFinite(Number(spec.min)) ? spec.min : 0);
  handicapInput.max = String(Number.isFinite(Number(spec.max)) ? spec.max : 999);
  handicapInput.step = String(Number.isFinite(Number(spec.step)) ? spec.step : 1);"""
SPEC_OFF = "  /* MUTANT M-b: the served spec is not applied to the control */"
TAG_OLD = '<input name="handicap" type="number" min="0" max="999" step="1" inputmode="numeric" autocomplete="off">'
TAG_OFF = '<input name="handicap" type="number" step="1" inputmode="numeric" autocomplete="off"> <!-- MUTANT M-d1: the tag range removed -->'
DOOR_OLD = "      if (!Number.isInteger(value) || value < spec.min || value > spec.max) {"
DOOR_OFF = "      if (!Number.isInteger(value)) { // MUTANT M-d2: the range clause removed"
DEAL_OLD = """  const spinner = eraSpinner === null
    ? null
    : (options.opponentPool === undefined || options.opponentPool === null
      ? eraSpinner
      : Number(options.opponentPool));"""
DEAL_OFF = "  const spinner = eraSpinner; // MUTANT M-c: options.opponentPool is ignored"

# (name, product file, old anchor, new text, node arms wanted, page arms wanted)
MUTANTS = [
    ("M-a-form-default-literal", APP_REL, VALUE_OLD, VALUE_OFF, [], ["a"]),
    ("M-b-applied-spec-off", APP_REL, SPEC_OLD, SPEC_OFF, [], ["b"]),
    ("M-c-spinner-value-ignored", MATCH_REL, DEAL_OLD, DEAL_OFF, ["C"], []),
    ("M-d1-tag-range-off", INDEX_REL, TAG_OLD, TAG_OFF, [], ["d1"]),
    ("M-d2-door-range-off", LOBBY_REL, DOOR_OLD, DOOR_OFF, [], ["d2"]),
]

# (mutant name, product file, old anchor, new text, probe pin, probe expectation, runner)
# Runner: "standalone" = _only.mjs (pure pins only); "insuite" = OPENCHQ_NODES_ONLY run.mjs.
# start_money and t032 are requiresCtx pins (they read ctx.config.sources / the served setup):
# standalone they fail on the CLEAN tree with the ctx-shape error (measured at e2980b9), so their
# shared-door probes must run in-suite, where the clean tree is green and a RED is attributable to
# the mutant. pb894 is pure and probes standalone.
MUTANT_PROBES = [
    ("M-b-applied-spec-off", APP_REL, SPEC_OLD, SPEC_OFF,
     "pb894_scenario_options_guard.mjs", "GREEN", "standalone"),
    ("M-d1-tag-range-off", INDEX_REL, TAG_OLD, TAG_OFF,
     "pb894_scenario_options_guard.mjs", "RED", "standalone"),
    ("M-d2-door-range-off", LOBBY_REL, DOOR_OLD, DOOR_OFF,
     "pb894_scenario_options_guard.mjs", "RED", "standalone"),
    # The deal seam, cited by frodo's #20230 census as already pinned at start_money:106-135
    # (spinner 10/30/0/5) and t032:557-559 (2023 spinner 300): under M-c both deals fall back to
    # the era default and both pins go red - measured, not assumed.
    ("M-c-spinner-value-ignored", MATCH_REL, DEAL_OLD, DEAL_OFF,
     "start_money.mjs", "RED", "insuite"),
    ("M-c-spinner-value-ignored", MATCH_REL, DEAL_OLD, DEAL_OFF,
     "t032_bot_level.mjs", "RED", "insuite"),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so no real account store is opened;
    the page leg starts its own server over a throwaway data dir. The caller controls
    OPENCHQ_NODES_ONLY per leg."""
    env = dict(os.environ)
    env.pop("OPENCHQ_DATA", None)
    env.pop("OPENCHQ_NODES_ONLY", None)
    env.update(env_extra)
    proc = subprocess.run(cmd, cwd=str(WT), env=env,
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    return proc.returncode, proc.stdout


def run_standalone(pin):
    return run_leg(["node", "web/test/nodes/_only.mjs", pin], {}, timeout=300)


def run_in_suite(pin):
    return run_leg(["node", "web/test/run.mjs"], {"OPENCHQ_NODES_ONLY": pin})


def run_page(out_dir):
    return run_leg(["node", LEG, "--out=" + out_dir], {}, timeout=300)


def node_arms_from_msg(msg):
    """The arm tokens of one joined failure message: 'C: ... | C: ...' -> ['C']."""
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([A-Z]):", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def standalone_arms(out):
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = node_arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def insuite_arms(out):
    for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M):
        arms = node_arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def page_arms(out):
    """The arm tokens of one page-leg run, off its own FAIL lines: 'FAIL (a) ...' -> ['a']."""
    arms = []
    for m in re.finditer(r"^FAIL \((a|b|d1|d2)\)", out, re.M):
        arms.append(m.group(1))
    return sorted(set(arms))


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
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT file.
    refuse_self_mutation("pb1056_opponent_spinner_deal_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    probes = []

    def three_legs(tag):
        out_dir = tempfile.mkdtemp(prefix="pb1056-page-" + tag + "-")
        s_rc, s_out = run_standalone(PINS[0])
        i_rc, i_out = run_in_suite(PINS[0])
        p_rc, p_out = run_page(out_dir)
        return (s_rc, s_out, i_rc, i_out, p_rc, p_out)

    # M0: the control - all three legs green on the clean tree, no arms.
    s_rc, s_out, i_rc, i_out, p_rc, p_out = three_legs("m0")
    s_arms, i_arms, p_arms = standalone_arms(s_out), insuite_arms(i_out), page_arms(p_out)
    m0_ok = s_rc == 0 and i_rc == 0 and p_rc == 0 and not s_arms and not i_arms and not p_arms
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s\n%s\nin-suite rc=%s arms=%s\n%s\npage rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, s_out, i_rc, i_arms, i_out, p_rc, p_arms, p_out)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, node_want, page_want in MUTANTS:
        target, original, before, mutated_md5 = mutate(rel, old, new)
        if target is None:
            rows.append((name, "FAIL(the anchor occurs %d times)" % original.decode("utf-8").count(old),
                         None, ""))
            continue
        try:
            s_rc, s_out, i_rc, i_out, p_rc, p_out = three_legs(name)
        finally:
            restored = restore(target, original)
            after = hashlib.md5(target.read_bytes()).hexdigest()
        s_arms, i_arms, p_arms = standalone_arms(s_out), insuite_arms(i_out), page_arms(p_out)
        node_want_s, page_want_s = sorted(set(node_want)), sorted(set(page_want))
        node_red = (s_rc != 0 and s_arms == node_want_s) if node_want_s else (s_rc == 0 and not s_arms)
        insuite_red = (i_rc != 0 and i_arms == node_want_s) if node_want_s else (i_rc == 0 and not i_arms)
        page_red = (p_rc != 0 and p_arms == page_want_s) if page_want_s else (p_rc == 0 and not p_arms)
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        if node_red and insuite_red and page_red and restored and before == after and dirty_set() == baseline:
            red = "+".join(node_want_s + page_want_s) or "none"
            verdict = "PASS(red %s) | " % red + md5_line
        else:
            reasons = []
            if not node_red:
                reasons.append("standalone not as declared (rc=%s arms=%s want %s)" % (s_rc, s_arms, node_want_s))
            if not insuite_red:
                reasons.append("in-suite not as declared (rc=%s arms=%s want %s)" % (i_rc, i_arms, node_want_s))
            if not page_red:
                reasons.append("page not as declared (rc=%s arms=%s want %s)" % (p_rc, p_arms, page_want_s))
            if not restored or before != after:
                reasons.append("the file was not restored")
            if dirty_set() != baseline:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + md5_line
        rows.append((name, verdict, s_rc,
                     "standalone rc=%s\n%s\nin-suite rc=%s\n%s\npage rc=%s arms=%s\n%s"
                     % (s_rc, s_out, i_rc, i_out, p_rc, p_arms, p_out)))

    # Shared-door probes: measured, not assumed. Each probe mutates the product surface, runs the
    # named pin under the runner its shape requires (pure pins standalone; requiresCtx pins
    # in-suite - standalone they fail on the clean tree with the ctx-shape error), restores, and
    # compares against the expected verdict. A RED that matches expectation is the shared-door
    # flag; a verdict that does not match is printed as a measurement mismatch.
    for mut_name, rel, old, new, probe_pin, probe_want, mode in MUTANT_PROBES:
        p_target, p_original, p_before, _ = mutate(rel, old, new)
        if p_target is None:
            continue
        try:
            if mode == "insuite":
                pr_rc, pr_out = run_in_suite(probe_pin)
            else:
                pr_rc, pr_out = run_standalone(probe_pin)
        finally:
            restore(p_target, p_original)
        got = "GREEN" if pr_rc == 0 else "RED"
        first = ""
        for line in pr_out.splitlines():
            if line.startswith(("FAIL", "Error")) or ": got " in line:
                first = line.strip()[:220]
                break
        probes.append((probe_pin, mut_name, probe_want, got, pr_rc, first, mode))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    after_dirty = dirty_set()
    print("dirty(after)=%d %s" % (len(after_dirty), " ".join(after_dirty) if after_dirty else "(clean)"),
          flush=True)
    ok = all(row[1].startswith("PASS") for row in rows) and not after_dirty
    print("PB1056_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    shared = []
    for probe_pin, mut_name, want, got, pr_rc, first, mode in probes:
        print("probe: %s under %s (%s): rc=%s %s (expected %s)%s"
              % (probe_pin, mut_name, mode, pr_rc, got, want,
                 (" - " + first) if first else ""))
        if got != want:
            shared.append("%s under %s measured %s, expected %s" % (probe_pin, mut_name, got, want))
        elif got == "RED":
            shared.append("%s under %s: SHARED DOOR (the same product surface), flagged per #20081"
                          % (probe_pin, mut_name))
    if shared:
        print("shared doors (measured, per PB-1037 / PM ruling #20081):")
        for line in shared:
            print("    " + line)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())