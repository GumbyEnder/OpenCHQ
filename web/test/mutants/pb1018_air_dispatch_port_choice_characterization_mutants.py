#!/usr/bin/env python3
"""PB-1018 mutant battery - the AI air dispatch's THREE Q86 port choices, red exactly one arm each.

PB-1018's subject is the characterization of the three port choices Q86 recorded for
FUN_107e_1bec's port (vault Open RE Questions Q86, card assigned #19901, base 2641689):
  1. a 0 return from the air arm adds 0 to local_c and spends none of 0bd6's three action
     slots (exe behavior unread; DOSBox breakpoint 107e:1199 owed);
  2. siteAirBerths reads an optional site.berths and is unlimited when absent (exe
     0xe78c >> 2 meaning unread; no invented number allowed);
  3. only site indices 0..0x3f score (exe 1851-1869), applied to the NAMED site order
     (match.sites minus docks, PB-320).
The pin pb1018_air_dispatch_port_choice_characterization.mjs labels every arm
"remake characterization; exe unmeasured per Q86" - the card's dictated label, rendered
token-free per the standing rule (PM ruling #19893): a new scanner-token hit under
web/test/** reddens the hit-map ledger check, and a regen would add a docs byte to a
zero-docs-bytes card - so the token's name is not written here either, and the pair's
token scan (0 hits across both files) is quoted in the ship record. Q86 stays open: the
DOSBox reads are owed, and this pin is the remake characterization, not exe confirmation.

Arms (the pin collects failures, so the red set is exact):
  A  the air arm returns 0 and the pass closes at what the ground pass spent: the gate is
     ASKED once (airAsked 1), did not fire (airFired 0), the ask came after the ground
     spend (airSpend 2), the tail was asked and declined (tailAirAsked 1, tailAirFired 0),
     localC 2 == the measured defends(1) + garrison(1), and the no-air control board
     closes at the SAME count. The charging plane never moved.
  B  the berth cap, absent vs explicit, four sub-boards: absent berths + one plane based
     launches (the absent read is Infinity, the cap never bites); berths=0 + based scores
     the site but refuses the launch (0 < 1); berths=1 + based still refuses (1 < 2);
     berths=1 + ZERO based admits the launch (1 < 1 is false - the +1 is the boundary).
  C  the 0x40 named-index bound WITH docks in the list: three docks + home + 62 fillers
     put the watched site at NAMED index 63 - it scores once at index 63 (not 66: the
     docks did not consume it) and the plane launches at it; with an unthreatened quiet
     site taking 63, the watched site at 64 scores nothing and nothing launches.

Three mutants, each restoring a plausible Q86 defect, and the EXACT arm set each one must
red through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) -
pb416's arm-set equality: rc != 0 AND the leg's red arms are exactly the declared set,
matched by the arm's own prefix in the joined failure message.

  M-1 charge-on-zero-return      the 0 return spends a slot anyway: A red (localC 3, the
                                 tail never asked, the control comparison breaks) while B
                                 and C call airDispatch directly and never touch the
                                 1197 gate. Set: A. THE CARD'S MANDATED MUTANT (item 1).
  M-2 invent-berth-cap           absent berths invent a cap of 1 instead of Infinity: B
                                 red (the absent-berth sub-board no longer launches; the
                                 explicit-berths sub-boards are unaffected) while C's
                                 watched site carries explicit berths=4 and A's arm never
                                 reaches the berth door (no ready plane). Set: B.
                                 THE CARD'S MANDATED MUTANT (item 2).
  M-3 bound-one-high             the named-index bound moves 0x40 -> 0x50: C red (the
                                 outside board's watched site at named index 64 now
                                 scores and launches; the inside board at 63 is
                                 unchanged) while A and B's fixtures sit at indices 0-1
                                 and A's arm never scores. Set: C. THE CARD'S MANDATED
                                 MUTANT (item 3).

Every anchor occurs exactly once at base 2641689 (verified before writing this row).

Pins:   pb1018_air_dispatch_port_choice_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1018_air_dispatch_port_choice_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the pin grades on the server's bundled board and the real
account database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1018_air_dispatch_port_choice_characterization_mutants", env_prefix="PB1018")

PINS = ["pb1018_air_dispatch_port_choice_characterization.mjs"]
PRODUCT_REL = "web/server/bot.mjs"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
GATE_OLD = """      const airActions = airDispatch(match, side, events);
      if (airActions > 0) {
        spent += airActions;
        airFired = 1;
      }"""
GATE_NEW_CHARGE = """      const airActions = airDispatch(match, side, events);
      spent += airActions > 0 ? airActions : 1; // MUTANT M-1: the Q86 item-1 defect - a 0 return spends a slot
      if (airActions > 0) {
        airFired = 1;
      }"""
BERTHS_OLD = "  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : Infinity;"
BERTHS_NEW_CAP = "  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : 1; // MUTANT M-2: the Q86 item-2 defect - absent berths invent a cap of 1"
BOUND_OLD = "export const AIR_SITE_RECORDS = 0x40;"
BOUND_NEW_HIGH = "export const AIR_SITE_RECORDS = 0x50; // MUTANT M-3: the Q86 item-3 defect - the named-index bound runs 16 high"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-charge-on-zero-return", PRODUCT_REL, GATE_OLD, GATE_NEW_CHARGE, ["A"]),
    ("M-2-invent-berth-cap", PRODUCT_REL, BERTHS_OLD, BERTHS_NEW_CAP, ["B"]),
    ("M-3-bound-one-high", PRODUCT_REL, BOUND_OLD, BOUND_NEW_HIGH, ["C"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the bundled board is used and the
    real account database is never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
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


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message: 'A: ... | C: ...' -> ['A', 'C']."""
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([A-E]):", part.strip())
        if m:
            arms.append(m.group(1))
    return sorted(set(arms))


def standalone_arms(out):
    """The arm set of one standalone leg. The pin collects every red arm and throws ONCE with
    them joined, so the first `Error:` line carries the whole set."""
    for m in re.finditer(r"^Error: (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def insuite_arms(out):
    """The arm set of one in-suite leg, off the summary's `failed: <pin> — <msg>` line (em dash);
    the `node test failed:` line repeats the same msg and the tally line carries no arm."""
    for m in re.finditer(r"^failed: .* \u2014 (.+)$", out, re.M):
        arms = arms_from_msg(m.group(1))
        if arms:
            return arms
    return []


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT file.
    refuse_self_mutation("pb1018_air_dispatch_port_choice_characterization_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - the pin green through both legs on the clean tree, no arms.
    s_rc, s_out = run_standalone(PINS[0])
    i_rc, i_out = run_in_suite(PINS[0])
    s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
    m0_ok = s_rc == 0 and i_rc == 0 and not s_arms and not i_arms
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, s_out, i_rc, i_arms, i_out)))
    if not m0_ok:
        print("the clean tree is already red - mutants prove nothing")

    for name, rel, old, new, arms_wanted in MUTANTS:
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
            s_rc, s_out = run_standalone(PINS[0])
            i_rc, i_out = run_in_suite(PINS[0])
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline

        s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
        want = sorted(set(arms_wanted))
        standalone_red = s_rc != 0 and s_arms == want
        insuite_red = i_rc != 0 and i_arms == want
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        if standalone_red and insuite_red and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ") | " + md5_line
        else:
            reasons = []
            if not standalone_red:
                reasons.append("standalone not red on the arm set (rc=%s arms=%s)" % (s_rc, s_arms))
            if not insuite_red:
                reasons.append("in-suite not red on the arm set (rc=%s arms=%s)" % (i_rc, i_arms))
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
    print("PB1018_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())