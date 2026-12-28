#!/usr/bin/env python3
"""PB-1032 mutant battery - the land repair sites and the "Repairs" indicator.

PB-1032's subject is WHICH CELLS the land repair counts and WHICH OWNERSHIPS it answers to,
pinned so a later DOSBox answer (PB-256 lane: painted block or record cell) shows up as a
deliberate red. The pin pb1032_land_unit_repair_sites_and_repairs_indicator.mjs labels every
arm "remake characterization; Manual p.23 repair sites" (the card's dictated label, rendered
token-free - the card's wording carries no ledger token).

Arms (the pin collects failures, so the red set is exact):
  A  own city + own base on a synthetic fixture, each with a piece on the site record's cell and
     pieces on painted-footprint RING cells (city east/west, base west). As coded the record-cell
     pieces rise by the configured rate with one repair_tick each and carry the cue; every ring-cell
     piece stays flat, silent, flagless and wordless; the door refuses a ring-cell order with the
     kind sentence while the SAME site accepts at its record cell (the refusal is about the cell).
  B  a neutral city and a neutral type-5 field (owner null) each with a piece, plus an own-city
     control. As coded the control rises with the cue; both neutral pieces stay flat, silent and
     flagless - the silence is the ownership term (site.owner === piece.side, move.mjs:1008), the
     control proves the site, kind and round mechanics are open.

Two mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 footprint-widened-lookup   siteAtCell keeps the record-cell hit, then scans the 3x3 painted
                                 block (footprints.json / D-026) only when the piece's own cell
                                 holds no site record (move.mjs) - the defect a D-026-overzealous
                                 porter writes ("a city is a painted block, not a point"). Arm A's
                                 three ring-cell pieces now find their site and repair: flat/silent/
                                 flagless/wordless assertions red - A red. Arm B's pieces all sit
                                 ON site records (exact hit, unchanged), so the neutral silence and
                                 the control are untouched - B stays green. Set: A.
  M-2 neutral-site-friendly      repairStep's friendly term accepts owner null/undefined (move.mjs)
                                 - the defect a porter writes when "friendly" gets read as "not
                                 enemy". Arm B's neutral city AND neutral type-5 field pieces now
                                 repair: flat/silent/flagless assertions red - B red. Arm A's
                                 fixture carries no owner-null site and its lookup is untouched, so
                                 the ring-cell silence and the record-cell rises are unchanged - A
                                 stays green. Set: B.

Why these two levers: the dark rungs the census found are exactly two - the lookup's cell
exactness (ring cells silent) and the friendly term's ownership strictness (owner null silent).
M-1 widens the lookup, M-2 loosens the ownership term. Each is the smallest change that flips
exactly one arm's graded fact, so the red sets are 1:1 and no arm rides another's mutant. The
CRUDE lookup variant (scan BEFORE the exact cell) is deliberately not shipped: it also
misidentifies the site for pieces standing on site cells whose 3x3 holds another site, and the
real board exposes that through pb447-A and pb290-c (see
/mnt/nas/host-ops/openchq/pb1032/darkness-probe-crude-scan.stdout) - the exact-miss-first shape
keeps M-1's red unambiguously arm A's rung.

Every anchor occurs exactly once at base 3368367 (verified before writing these rows):
  web/server/move.mjs    return map.get(Number(piece.y) * CELL_W + Number(piece.x)) || null;
                         (siteAtCell, the exact-cell lookup)
  web/server/move.mjs    const friendly = Boolean(site) && site.owner === piece.side &&
                         repairSite(site, piece);   (the step's friendly term)

Darkness (AC1): both rungs were probed dark over the nine-pin repair family through the
standalone runner before this battery was written -
/mnt/nas/host-ops/openchq/pb1032/pb1032-darkness-probe.py + darkness-probe.stdout.

Pins:   pb1032_land_unit_repair_sites_and_repairs_indicator.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1032_land_unit_repair_sites_and_repairs_indicator_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the product file's md5 before==after printed on its own line;
neither leg sets OPENCHQ_DATA, so the pin grades on its synthetic fixture and the real account
database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1032_land_unit_repair_sites_and_repairs_indicator_mutants", env_prefix="PB1032")

PINS = ["pb1032_land_unit_repair_sites_and_repairs_indicator.mjs"]
MOVE_REL = "web/server/move.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing these rows).
SITE_OLD = "return map.get(Number(piece.y) * CELL_W + Number(piece.x)) || null;"
SITE_NEW = ("const exact = map.get(Number(piece.y) * CELL_W + Number(piece.x)); if (exact) return exact; "
            "for (let dy = -1; dy <= 1; dy += 1) { for (let dx = -1; dx <= 1; dx += 1) "
            "{ const hit = map.get(Number(piece.y + dy) * CELL_W + Number(piece.x + dx)); "
            "if (hit) return hit; } } return null; // MUTANT M-1: repair reads the painted footprint block when the record cell misses")
FRIENDLY_OLD = "const friendly = Boolean(site) && site.owner === piece.side && repairSite(site, piece);"
FRIENDLY_NEW = ("const friendly = Boolean(site) && (site.owner === piece.side || site.owner === null "
                "|| site.owner === undefined) && repairSite(site, piece); // MUTANT M-2: a neutral (ownerless) site counts as friendly")

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-footprint-widened-lookup", MOVE_REL, SITE_OLD, SITE_NEW, ["A"]),
    ("M-2-neutral-site-friendly", MOVE_REL, FRIENDLY_OLD, FRIENDLY_NEW, ["B"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so no real account store is opened;
    the caller controls OPENCHQ_NODES_ONLY per leg."""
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
    refuse_self_mutation("pb1032_land_unit_repair_sites_and_repairs_indicator_mutants", PINS, MUTANTS)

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
    print("PB1032_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-34s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())