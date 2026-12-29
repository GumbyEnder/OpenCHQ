#!/usr/bin/env python3
"""PB-1060 mutant battery - the NO OPPONENT empty-value pin on the launch form, served path.

PB-1060's subject is what the port does as coded at base a7d06a18 with the opponent-money spinner
under NO OPPONENT (manual p.35 l.1126-1137, the manual's third setup choice; the spinner is the
OPPONENT'S money, manual p.17, which gives no default). With no opponent there is nobody to give it
to, so the page disables the field and empties it rather than sending a number the lobby would
refuse: app.js syncOpponentFields (:5973-5985) writes value "" and disabled true under NO OPPONENT,
the submit guard (:6045-6047) sends nothing from a disabled empty field, and the lobby's startBot
door accepts the sentinel with no handicap (lobby.mjs:1313-1346). PB-312's leg pinned the disable
(disabled === true) and captured the value into the mark's detail but graded only the disable; the
EMPTY VALUE, the switch-back re-apply, and the page's own launch message are this card's pins.

Arms (the node pin collects failures, so its red set is exact; the page leg's marks carry the card
arm in every line, so its red set is exact too):
  a  the page leg: choosing NO OPPONENT leaves the opponent's starting money control EMPTY
     (value === "") and DISABLED. The disable is pb312's (tests/e2e/pb312-no-opponent.mjs:186-193);
     the EMPTY VALUE is new here (the M-a lever is app.js:5980, the only line that writes it).
  b  the page leg: switching BACK from NO OPPONENT to a computer level re-applies the era's served
     default from /api/setup - 1942 reads 30 (handicap.defaults). The page's own re-apply is
     levelSelect change -> syncOpponentFields -> applyHandicap (:5984 -> :5987-6003); no earlier leg
     drives the NO-OPPONENT -> level transition.
  C  the node leg (card arm (c), server side): the lobby door accepts the NO OPPONENT launch as
     coded - the config's own sentinel as the level and NO handicap - opens a room of that era,
     seats no machine, and names the far seat as the empty seat in words.
  c  the page leg (card arm (c), page side): the launch sends whatever the code sends, as coded -
     the wire capture of the page's own socket carries the sentinel and NO handicap - and the server
     accepts it: a room opens whose far seat is the empty seat.

Three mutants, one per arm, and the EXACT arm set each one must red (measured, not assumed): the
node leg runs through BOTH its legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx);
the page leg runs once per mutant against the mutated tree's own server and page. rc != 0 AND the
red set exactly the declared set, matched by the arm's own token in the leg's own failure lines.

  M-a no-opponent-value-literal   app.js:5980 writes "0" instead of "" under NO OPPONENT
                                  -> page a red (the value is no longer empty); b/c and the node
                                  leg green (the field stays disabled, so the launch still sends
                                  nothing and the re-apply is untouched). Set: a.
  M-b switch-back-reapply-off     app.js:5984 the applyHandicap() call removed -> page b red ONLY
                                  through the switch-back (the NO OPPONENT branch and the launch are
                                  untouched, so a/c stay green). Set: b.
  M-c is-no-opponent-off          rules.mjs isNoOpponent -> false (SERVER side) -> node C red (the
                                  sentinel is read as a level, opponentLevelOf(sentinel) is null, the
                                  door refuses, no room) AND page c red (the launch is refused, no
                                  room). a/b green (page control state, no server). Set: C, c.

Shared doors, measured and flagged per PB-1037 / PM ruling #20081 (the probe prints the measurement;
it does not gate the battery - the battery grades PB-1060's own 1:1):
  * M-c also reds pb312_no_opponent - isNoOpponent IS that pin's whole subject (the sentinel is its
    premise); flagged, carried as measured. M-c is the ONLY mutant with a shared node door: M-a and
    M-b mutate the page-side app.js, which no server-side node pin reads, and the page-side shared
    surface (pb312's e2e disable mark) grades disabled === true, which M-a leaves true - measured and
    noted, not re-graded here.

Labels: every arm carries the card's "remake characterization; opponent money defaults not confirmed
from the exe" (manual p.17 gives no default; the per-era spinner defaults are remake values - config
sources carry the PB-265 captures for 1918/1986/2023 and a labelled stand-in for 9999). No marker
literal is written in this file or in either leg: the ledger census is untouched (305 hits / 104
rows at base and tip).

Pins:   pb1060_no_opponent_handicap.mjs                       (node leg)
        tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs  (page leg)
  standalone: node web/test/nodes/_only.mjs pb1060_no_opponent_handicap.mjs
  in-suite:   OPENCHQ_NODES_ONLY=pb1060_no_opponent_handicap.mjs node web/test/run.mjs
  page:       node tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs [--out=<dir>]
Usage:  python3 web/test/mutants/pb1060_no_opponent_handicap_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1060_no_opponent_handicap_mutants", env_prefix="PB1060")

PINS = ["pb1060_no_opponent_handicap.mjs"]
LEG = "tests/e2e/pb1060-no-opponent-handicap-empty-value-live.mjs"

APP_REL = "web/public/app.js"
RULES_REL = "web/server/rules.mjs"

# Each anchor occurs exactly once at base a7d06a18 (verified before writing these rows).
VALUE_OLD = """    handicapInput.disabled = true;
    handicapInput.value = "";"""
VALUE_OFF = """    handicapInput.disabled = true;
    handicapInput.value = "0"; // MUTANT M-a: a value instead of the empty field"""
REAPPLY_OLD = """    return;
  }
  applyHandicap();
}"""
REAPPLY_OFF = """    return;
  }
  /* MUTANT M-b: the switch-back re-apply is removed */
}"""
ISNO_OLD = "  return Boolean(spec) && value !== undefined && value !== null && String(value) === spec.value;"
ISNO_OFF = "  return false; // MUTANT M-c: the sentinel is no longer recognised as NO OPPONENT"

# (name, product file, old anchor, new text, node arms wanted, page arms wanted)
MUTANTS = [
    ("M-a-no-opponent-value-literal", APP_REL, VALUE_OLD, VALUE_OFF, [], ["a"]),
    ("M-b-switch-back-reapply-off", APP_REL, REAPPLY_OLD, REAPPLY_OFF, [], ["b"]),
    ("M-c-is-no-opponent-off", RULES_REL, ISNO_OLD, ISNO_OFF, ["C"], ["c"]),
]

# (mutant name, product file, old anchor, new text, probe pin, probe expectation, runner)
# Runner: "standalone" = _only.mjs (pure pins only); "insuite" = OPENCHQ_NODES_ONLY run.mjs.
# pb312_no_opponent is a requiresCtx wire pin (it reads ctx.sqlite and drives a real socket), so
# its shared-door probe runs in-suite, where the clean tree is green and a RED is attributable to
# the mutant. isNoOpponent is pb312's whole subject, so M-c reds it - measured, not assumed.
MUTANT_PROBES = [
    ("M-c-is-no-opponent-off", RULES_REL, ISNO_OLD, ISNO_OFF,
     "pb312_no_opponent.mjs", "RED", "insuite"),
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
    return run_leg(["node", LEG, "--out=" + out_dir], {}, timeout=420)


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
    for m in re.finditer(r"^FAIL \((a|b|c)\)", out, re.M):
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
    refuse_self_mutation("pb1060_no_opponent_handicap_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    probes = []

    def three_legs(tag):
        out_dir = tempfile.mkdtemp(prefix="pb1060-page-" + tag + "-")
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
    print("PB1060_MUTANTS " + ("OK" if ok else "FAIL"))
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