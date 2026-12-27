#!/usr/bin/env python3
"""PB-1016 mutant battery - the per-round oil Out bill's per-piece term: army counted, aircraft skipped.

PB-1016's subject is the DELTA characterization of the fact pb659_frames grades as frame totals:
the add AND remove directions on both measured frames (1986 Blue 1812, 1942 Blue 1808), the
army-side delta (no existing pin asserts that adding or removing one army piece moves Out by the
coded rate), and the rate read from config on the delta. The pin
pb1016_per_piece_oil_bill_excludes_aircraft.mjs labels every arm
"remake characterization; Q87.1 open item (the fit is not a function read)" - the card's dictated
label named the ledger-scanner token and is rendered token-free per the standing rule (a new token
hit under web/test/** reddens the hit-map ledger check; a regen would add a docs byte to a
zero-docs-bytes card). Q87.1 stays open: the exe's walk (FUN_15f4_0664 / FUN_15f4_0d7e) is unread.

Arms (the pin collects failures, so the red set is exact):
  A  the two measured frames reproduce exactly, with the per-piece term on the army only:
     1986 Blue 1812 (31 cities x 50 + 200 + 2 x 31, board holds 31 army + 6 aircraft) and
     1942 Blue 1808 (1750 + 2 x 29, board holds 29 army + 7 aircraft); an all-pieces bill would
     give 1824 / 1822
  B  adding or removing one aircraft leaves Out unchanged (both directions, both eras, the other
     seat's bill too; the plane is counted but not charged: [pieces, air, charged] deltas [1,1,0])
  C  adding or removing one army piece moves Out by the coded per-piece rate (config-read)

Three mutants, each restoring a plausible defect, and the EXACT arm set each one must red through
BOTH legs (standalone _only.mjs and the in-suite OPENCHQ_NODES_ONLY ctx) - pb416's arm-set
equality: rc != 0 AND the leg's red arms are exactly the declared set, matched by the arm's own
prefix in the joined failure message, not a token found anywhere in the output.

  M-1 bill-all-pieces          the per-piece walk stops subtracting the air force: A red (the
                               measured frames bill 1824 / 1822 instead of 1812 / 1808) and B red
                               (a plane now moves the bill). C keeps its delta (the army count
                               still steps by one). Set: A + B. THE CARD'S MANDATED MUTANT.
  M-2 piece-term-zeroed        the per-piece term is switched off: A red (the frames bill the
                               cities + base only) and C red (no delta at all). B stays green (a
                               plane moved nothing before and nothing now). Set: A + C.
  M-3 air-count-off-by-one     the air subtraction runs one high: A red (charged 30 / 28, the
                               frames bill 1810 / 1806). B stays green (the constant cancels in
                               every delta) and C stays green (the army step is still one).
                               Set: A.

Every anchor occurs exactly once at base 2641689 (verified before writing this row).

Pins:   pb1016_per_piece_oil_bill_excludes_aircraft.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1016_per_piece_oil_bill_excludes_aircraft_mutants.py [--worktree <path>] [--log <path>]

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

WT, LOG = battery("pb1016_per_piece_oil_bill_excludes_aircraft_mutants", env_prefix="PB1016")

PINS = ["pb1016_per_piece_oil_bill_excludes_aircraft.mjs"]
PRODUCT_REL = "web/server/resources.mjs"

# Each anchor occurs exactly once at base 2641689 (verified before writing this row).
CHARGED_OLD = "const charged = Math.max(0, pieces - air);"
CHARGED_NEW_ALL = "const charged = Math.max(0, pieces); // MUTANT M-1: aircraft are billed too"
CHARGED_NEW_OFFBY = "const charged = Math.max(0, pieces - air - 1); // MUTANT M-3: the air count runs one high"
PIECE_OUT_OLD = "const pieceOut = roundFrame ? perPiece * charged : 0;"
PIECE_OUT_NEW = "const pieceOut = 0; // MUTANT M-2: the per-piece term is gone"

# (name, product file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-bill-all-pieces", PRODUCT_REL, CHARGED_OLD, CHARGED_NEW_ALL, ["A", "B"]),
    ("M-2-piece-term-zeroed", PRODUCT_REL, PIECE_OUT_OLD, PIECE_OUT_NEW, ["A", "C"]),
    ("M-3-air-count-off-by-one", PRODUCT_REL, CHARGED_OLD, CHARGED_NEW_OFFBY, ["A"]),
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
    refuse_self_mutation("pb1016_per_piece_oil_bill_excludes_aircraft_mutants", PINS, MUTANTS)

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
    print("PB1016_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())