#!/usr/bin/env python3
"""PB-1045 mutant battery - the base a NEWLY BOUGHT aircraft gets, as coded at base 3368367.

PB-1045's subject is the purchase-door composition economy.buy -> placement -> piece ->
airBriefing.base: which base the remake gives a newly bought aircraft, measured through the
real purchase door. The pin pb1045_aircraft_purchase_base_assignment_characterization.mjs
labels every arm "remake characterization; PB-325 open, not confirmed from the exe" (the
card's dictated label, rendered token-free per PM ruling #19893).

Arms (the pin collects failures, so the red set is exact):
  A  an aircraft bought at a valid base city (a decoy strip listed FIRST and in reach) takes
     the bought city as its base - the own-cell rule through the purchase door (card arm (a)).
  B  an aircraft bought on a carrier cell whose nearest valid base is not the placement cell
     takes the NEAREST strip, not the carrier and not the first listed (card arm (b)).
  C  an aircraft bought on a carrier cell equidistant from two strips takes the LOWER site id
     (card arm (c)).
  D  control: a non-aircraft purchase gets no base field, and a bought aircraft piece carries
     no stored base either - the base is derived, never stored (card arm (d)).

Four mutants, each restoring a plausible defect, and the EXACT arm set each one must red
through BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's
arm-set equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the
arm's own prefix in the joined failure message, not a token found anywhere in the output.

  M-1 array-order-berth         baseFor's own-cell + nearest scan is reverted to the documented
                                pre-PB-325 shape, `(match.sites || []).find(...)` - the first
                                friendly strip inside the reach radius in ARRAY order. Arm A's
                                London is passed over for the first-listed Paris; arm B's
                                Odessa for the first-listed Kiev; arm C's Tunis for the
                                first-listed Tripoli. Set: A, B, C. This is the minimal defect
                                that moves arm A: the nearest scan backs the own-cell clause at
                                d=0, so no single-clause lever can move A alone (measured).
                                It also reds pb325_air_base's (a)/(b)/(d) arms - disclosed in
                                the pin header rather than claimed as unique here.
  M-2 tie-disjunct-drop         the `d === best && home && lowerSiteId(site, home)` disjunct is
                                removed, so a tie keeps the FIRST-listed strip. Arm A (own cell)
                                and arm B (no tie, d=6 vs d=3) are untouched; arm C's tie now
                                keeps Tripoli (id 77) instead of Tunis (id 12). Set: C - the
                                mutant that proves arm C's tie assertion is load-bearing.
  M-3 first-in-reach            the distance comparison is replaced by a `home === null` gate,
                                so the FIRST strip in reach wins regardless of distance. Arm A
                                is untouched (own cell); arm B now keeps Kiev (first listed)
                                instead of Odessa (nearest); arm C now keeps Tripoli instead of
                                Tunis. Set: B, C.
  M-4 stored-base-stamp         economy.buy's piece literal gains `base: home ? home.id : null`
                                - the shape a future card might add if the DOSBox answer says
                                the original stores a base at purchase. Arms A/B/C read the
                                briefing, never the piece, so they stay green; arm D's
                                hasOwnProperty checks red on both the infantry and the aircraft
                                piece. Set: D - a second product file's door, and the proof the
                                control grades the piece record, not the briefing.

The coupling, honestly: arms A/B/C share baseFor's one berth-search door. Measured: no lever
moves A without B and C (the nearest scan backs the own-cell clause at d=0), and every lever
that moves B's pick also moves C's tie winner. The four mutants shipped here are the four with
DISTINCT exact sets and they cover every arm; a strict one-mutant-per-arm bijection would
require a different arm set, which the card's arms (a)/(b)/(c) do not admit. Same shape as PM
ruling #20081; the ship record carries it in the honest list.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/air.mjs      the strips/own/scan block (const strips = ... through if (home) return home;)
  web/server/air.mjs      the scan condition line (if (d < best || (d === best && home && ...)))
  web/server/economy.mjs  the piece literal close (pinned: false, followed by the closing brace)

Darkness (AC1): the census in the pin header - pb325_air_base.mjs grades the derivation over
hand-built planes, t021_layers.mjs buys an aircraft but grades the layer facts and the mission
menu, the economy node buys infantry/tank only, and no accepted pin grades the purchase-door
base identity. Probe: /mnt/nas/host-ops/openchq/pb1045/probe.stdout (the four arms answered
London / Odessa / Tunis / no-field through the real buy() door, root-invariant both ways).

Pins:   pb1045_aircraft_purchase_base_assignment_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1045_aircraft_purchase_base_assignment_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA and the real account database is never opened (run.mjs owns a
throwaway mkdtemp store per process). The pin's facts are root-invariant - the fixture builds
its own board and sites (measured with and without OPENCHQ_WEB_DATA/OPENCHQ_DATA) - so the
legs grade without it.
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1045_aircraft_purchase_base_assignment_characterization_mutants", env_prefix="PB1045")

PINS = ["pb1045_aircraft_purchase_base_assignment_characterization.mjs"]
AIR_REL = "web/server/air.mjs"
ECON_REL = "web/server/economy.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
SEARCH_OLD = """  const strips = (match.sites || []).filter((site) => site && site.owner === side && isAirStrip(site.kind));
  const own = strips.find((site) => Number(site.x) === Number(from.x) && Number(site.y) === Number(from.y));
  if (own) return own;
  let home = null;
  let best = Infinity;
  for (const site of strips) {
    const d = chebyshev(from, site);
    if (d > reach) continue;
    if (d < best || (d === best && home && lowerSiteId(site, home))) {
      home = site;
      best = d;
    }
  }
  if (home) return home;"""
SEARCH_ARRAY_ORDER = """  const own = (match.sites || []).find((site) => site && site.owner === side && isAirStrip(site.kind)
    && chebyshev(from, site) <= reach); // MUTANT M-1: the pre-PB-325 array-order find
  if (own) return own;"""
SCAN_OLD = "    if (d < best || (d === best && home && lowerSiteId(site, home))) {"
SCAN_NO_TIE = "    if (d < best) { // MUTANT M-2: the tie-to-lower-id disjunct removed"
SCAN_FIRST = "    if (home === null) { // MUTANT M-3: first strip in reach wins; the distance compare is gone"
PIECE_OLD = """    pinned: false,
  };"""
PIECE_STAMPED = """    pinned: false,
    base: home ? home.id : null, // MUTANT M-4: a stored base field on every bought piece
  };"""

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-array-order-berth", AIR_REL, SEARCH_OLD, SEARCH_ARRAY_ORDER, ["A", "B", "C"]),
    ("M-2-tie-disjunct-drop", AIR_REL, SCAN_OLD, SCAN_NO_TIE, ["C"]),
    ("M-3-first-in-reach", AIR_REL, SCAN_OLD, SCAN_FIRST, ["B", "C"]),
    ("M-4-stored-base-stamp", ECON_REL, PIECE_OLD, PIECE_STAMPED, ["D"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so no real account store is opened;
    the pin's facts are root-invariant, so the fixture grades identically. The caller
    controls OPENCHQ_NODES_ONLY per leg."""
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
    """The arm prefixes of one joined failure message: 'A: ... | B: ...' -> ['A', 'B']."""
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
    refuse_self_mutation("pb1045_aircraft_purchase_base_assignment_characterization_mutants", PINS, MUTANTS)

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
    print("PB1045_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())