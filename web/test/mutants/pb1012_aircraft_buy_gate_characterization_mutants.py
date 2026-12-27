#!/usr/bin/env python3
"""PB-1012 mutant battery - the AI aircraft purchase gate characterization guard.

PB-1012's subject is the PRODUCT gate itself: seatAirBuyGate (web/server/bot.mjs:1135-1175 at
base 0ea2de1). pb1012_aircraft_buy_gate_characterization.mjs is PURE (hand-built matches, no
board, no tick) and grades every branch of the gate on both sides of every edge; this battery
mutates the gate's own code - one row per branch - and grades the exact arm set each mutation
reddens. The committed diff stays tests-only: the product file is mutated at runtime and
restored byte-for-byte, with its md5 printed before/mutated/after on every row.

Arms (see the pin header):
  A  the air-ratio edge (both sides, floor(), the sea term of the denominator)
  B  the cash edge (both sides, zero, the missing-seat-record NaN)
  C  the era edge (1918 fence, buyable eras, the 9999 latch cold/mass/sighting, blacklist)
  D  the doors and malformed shapes (no seat, bad side, empty board, no-air mark)

Rows (standalone AND in-suite red on the declared set - the pin is pure, so a product mutation
reddens both legs identically; unlike PB-1011's harness row, neither leg is exempt here):
  M-1  sea-term-drop          surface = land            -> A (the sea composition refuses/buys flip)
  M-2  ratio-comparison-flip  share < air               -> A, D (boundary equalities flip to buys)
  M-3  floor-to-ceil          Math.ceil(surface / 5)    -> A (share 6 at surface 29, 5 at 24)
  M-4  cash-comparison-flip   cash <= price             -> B (the price-exact buy refuses)
  M-5  nan-guard-drop         cash < price only         -> B (the missing seat record buys)
  M-6  era-gate-swap          era === "1999"            -> C (1918 buys, the fence is dead)
  M-7  mass-threshold-plus-one  > AIR_CONTACT_MASS + 1  -> C (the 21-record mass buy refuses)
  M-8  sighting-latch-drop    insideSight never true    -> C (the sighting buy refuses)
  M-9  noair-door-disable     isNoAirMatch branch dead  -> D (the marked match buys)
  M-10 noseat-door-narrow     !match only               -> D (the unknown side gets a ratio answer)

Every anchor occurs exactly once at base 0ea2de1 (verified before writing these rows).

Pins:   pb1012_aircraft_buy_gate_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1012_aircraft_buy_gate_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the edited file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the pin grades on hand-built matches alone and the real
account database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1012_aircraft_buy_gate_characterization_mutants", env_prefix="PB1012")

PINS = ["pb1012_aircraft_buy_gate_characterization.mjs"]
SUBJECT_REL = "web/server/bot.mjs"

# (name, file, old anchor, new text, standalone red arms, in-suite red arms)
MUTANTS = [
    ("M-1-sea-term-drop", SUBJECT_REL,
     "const surface = land + sea;",
     "const surface = land; // PB-1012 M-1: hulls dropped from the denominator",
     ["A"], ["A"]),
    ("M-2-ratio-comparison-flip", SUBJECT_REL,
     "if (share <= air) {",
     "if (share < air) { // PB-1012 M-2: boundary equality now buys",
     ["A", "D"], ["A", "D"]),
    ("M-3-ratio-floor-to-ceil", SUBJECT_REL,
     "const share = Math.floor(surface / AIR_BUY_RATIO);",
     "const share = Math.ceil(surface / AIR_BUY_RATIO); // PB-1012 M-3: share rounds up",
     ["A"], ["A"]),
    ("M-4-cash-comparison-flip", SUBJECT_REL,
     "if (!Number.isFinite(price) || !Number.isFinite(cash) || cash < price) {",
     "if (!Number.isFinite(price) || !Number.isFinite(cash) || cash <= price) { // PB-1012 M-4",
     ["B"], ["B"]),
    ("M-5-nan-guard-drop", SUBJECT_REL,
     "if (!Number.isFinite(price) || !Number.isFinite(cash) || cash < price) {",
     "if (cash < price) { // PB-1012 M-5: the finiteness guards dropped",
     ["B"], ["B"]),
    ("M-6-era-gate-swap", SUBJECT_REL,
     'if (era === "1918") return { buy: false, why: "era 0 (1918): the arm is inside `0x19e != 0` (:3379)" };',
     'if (era === "1999") return { buy: false, why: "era 0 (1918): the arm is inside `0x19e != 0` (:3379)" }; // PB-1012 M-6',
     ["C"], ["C"]),
    ("M-7-mass-threshold-plus-one", SUBJECT_REL,
     "if (mine.length > AIR_CONTACT_MASS) return true;",
     "if (mine.length > AIR_CONTACT_MASS + 1) return true; // PB-1012 M-7: 21 records no longer enough",
     ["C"], ["C"]),
    ("M-8-sighting-latch-drop", SUBJECT_REL,
     "if (insideSight(own, enemy)) return true;",
     "if (false && insideSight(own, enemy)) return true; // PB-1012 M-8: the sighting never earns the latch",
     ["C"], ["C"]),
    ("M-9-noair-door-disable", SUBJECT_REL,
     "if (isNoAirMatch(match)) {",
     "if (false && isNoAirMatch(match)) { // PB-1012 M-9: the PB-788 fixture door disabled",
     ["D"], ["D"]),
    ("M-10-noseat-door-narrow", SUBJECT_REL,
     'if (!match || !SIDES.has(side)) return { buy: false, why: "no seat" };',
     'if (!match) return { buy: false, why: "no seat" }; // PB-1012 M-10: the side check dropped',
     ["D"], ["D"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the real account database is never
    opened; the pin grades on hand-built matches and needs no board. The caller controls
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


def arms_from_msg(msg):
    """The arm prefixes of one joined failure message. The pin labels its fixtures A1..D4 and
    prefixes the throw with 'node test <name>: ', so the first split part carries that prefix:
    strip it from the head, then read each arm off its fixture label ('A5: ...' -> A)."""
    msg = re.sub(r"^node test [A-Za-z0-9_]+: ", "", msg)
    arms = []
    for part in msg.split(" | "):
        m = re.match(r"^([A-D])\d+:", part.strip())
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


def grade_leg(rc, arms, wanted):
    """True when the leg matches its declared expectation: green (wanted == []) or red on
    exactly the declared arm set."""
    if wanted == []:
        return rc == 0 and not arms
    return rc != 0 and arms == sorted(set(wanted))


def main():
    # PB-803: no row may edit a node it grades. Every row carries the PRODUCT gate file, never
    # the pin; refuse_self_mutation confirms the split.
    refuse_self_mutation("pb1012_aircraft_buy_gate_characterization_mutants", PINS, MUTANTS)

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

    for name, rel, old, new, s_wanted, i_wanted in MUTANTS:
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
        s_ok = grade_leg(s_rc, s_arms, s_wanted)
        i_ok = grade_leg(i_rc, i_arms, i_wanted)
        md5_line = "%s md5 before=%s mutated=%s after=%s restored=%s" % (
            rel, before, mutated_md5, after, restored)
        want_s = " + ".join(s_wanted) if s_wanted else "green"
        want_i = " + ".join(i_wanted) if i_wanted else "green"
        if s_ok and i_ok and restored and before == after and not drift:
            verdict = ("PASS(red %s standalone | in-suite %s) | %s" % (want_s, want_i, md5_line))
        else:
            reasons = []
            if not s_ok:
                reasons.append("standalone not on its arm set (rc=%s arms=%s, wanted %s)"
                               % (s_rc, s_arms, want_s))
            if not i_ok:
                reasons.append("in-suite not on its expectation (rc=%s arms=%s, wanted %s)"
                               % (i_rc, i_arms, want_i))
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
    print("PB1012_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-38s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())