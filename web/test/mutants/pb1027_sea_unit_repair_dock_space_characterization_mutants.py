#!/usr/bin/env python3
"""PB-1027 mutant battery - the sea-unit repair dock-space characterization, red exactly one
arm each.

PB-1027's subject is where a damaged SEA unit recovers strength in the remake: own-city dock
spaces only, never above starting maximum (vault Dev Tasks PB-1027, card assigned #20034, base
3368367; manual l.701 "Sea units can recover only in the dock spaces of a city", l.703 cap).
The dock-kind restriction lives in repairSite (move.mjs:944, the sea branch takes "dock"/
"docks" and nothing else) and the gates in repairStep (:1013). The dark seam this battery
grades is the SEA side of that restriction: the darkness probe (pb1027-darkness-probe.sh,
log /mnt/nas/host-ops/openchq/pb1027/darkness-probe.stdout) widened the sea branch and found
pb677/pb959/pb447/pb945 all stay GREEN - the restriction is dark in all four, load-bearing
only where pb373/pb439/pb1027 grade it.

The pin pb1027_sea_unit_repair_dock_space_characterization.mjs labels every arm
"remake characterization; manual l.701 sea dock rule" - the card's dictated label, rendered
token-free per the standing rule (PM ruling #19893): the ledger scan (tools/pb719-ledger.py:300)
counts the two scanner tokens under web/test/**, and neither token is written here or in the
pin, so the counted hits do not move.

Arms (the pin collects failures, so the red set is exact):
  A  the dock row: a damaged cruiser in an own "dock" recovers +repairPerRound with the cue
     on; the plural "docks" spelling repairs identically; a cruiser at max-2 stops AT max
     (never above), drops the cue, and the next pass emits nothing (l.701/l.703).
  B  no repair ground elsewhere: the same cruiser in the OPEN (no site) and on own CITY /
     BASE / CAPITAL / oil-field cells recovers nothing - the sea branch takes docks only.
  C  an enemy dock repairs nothing - the owner gate (move.mjs:1008), not the kind term.
  D  an ENGAGED cruiser in an own dock repairs nothing - the fighting gate (:1005/:1013).
  E  a MOVING cruiser in an own dock repairs nothing - the moving gate (pb677's row).

Five mutants, one per arm. Each edits web/server/move.mjs (the product step code the pin
grades - the darkness probe mutated the same file) and restores it byte-for-byte; the EXACT
arm set each one must red through BOTH legs (standalone _only.mjs and the in-suite
OPENCHQ_NODES_ONLY ctx) - pb416/pb1022's arm-set equality: rc != 0 AND the leg's red arms are
exactly the declared set, matched by the arm's own prefix in the joined failure message. The
five sets are disjoint singletons - no nesting to disclose.

  M-1 cap-off              move.mjs:1018 `Math.min(max, before + rate)` loses the cap: a
                           cruiser at max-2 in a dock overshoots to max+rate. A red (the cap
                           row); B/C/D/E green (no repair happens on those rows). Set: A.
  M-2 sea-branch-widened   move.mjs:944 the sea branch `return true`: a ship repairs on ANY
                           own site. B red (own city/base/capital/oil-field cells each repair);
                           A green (a dock still repairs), C green (the owner gate still blocks
                           an enemy dock), D/E green (the gates still block). Set: B. This is
                           the darkness probe's P-1 mutation, now graded as a load-bearing arm.
  M-3 owner-check-off      move.mjs:1008 the friendly term loses `site.owner === piece.side`:
                           an enemy dock passes the friendly check. C red (enemy dock repairs);
                           A green (own dock), B green (the sea branch still rejects the kind),
                           D/E green. Set: C.
  M-4 fighting-term-off    move.mjs:1013 the gate loses `fighting`: contact no longer withholds
                           the bar. D red (engaged cruiser in a dock repairs); A green, B green,
                           C green (owner gate), E green (moving gate). Set: D.
  M-5 moving-term-off      move.mjs:999 `const moving` neutralized to false: a live path no
                           longer withholds the bar. E red (moving cruiser in a dock repairs);
                           A green, B green, C green, D green (fighting gate). Set: E.

All five anchors occur exactly once at base 3368367 (verified before writing this row).

Pins:   pb1027_sea_unit_repair_dock_space_characterization.mjs
  standalone: node web/test/nodes/_only.mjs <pin>
  in-suite:   OPENCHQ_NODES_ONLY=<pin> node web/test/run.mjs
Usage:  python3 web/test/mutants/pb1027_sea_unit_repair_dock_space_characterization_mutants.py [--worktree <path>] [--log <path>]

The tree must be clean before and after (dirty(before)=0 / dirty(after)=0); every mutant is
restored byte-for-byte with the file's md5 before==after printed on its own line; neither
leg sets OPENCHQ_DATA, so the pin grades on synthetic probe rooms and the real account
database is never opened (run.mjs owns a throwaway mkdtemp store per process).
"""
import hashlib
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb1027_sea_unit_repair_dock_space_characterization_mutants", env_prefix="PB1027")

PINS = ["pb1027_sea_unit_repair_dock_space_characterization.mjs"]
MOVE_REL = "web/server/move.mjs"

# Each anchor occurs exactly once at base 3368367 (verified before writing this row).
CAP_OLD = "    piece.strength = Math.min(max, before + rate);"
CAP_NEW = "    piece.strength = before + rate; // MUTANT M-1: the cap removed (PB-1027 battery)"

SEA_OLD = '  if (piece.domain === "sea") return site.kind === "dock" || site.kind === "docks";'
SEA_NEW = '  if (piece.domain === "sea") return true; // MUTANT M-2: any own site (PB-1027 battery)'

OWNER_OLD = "    const friendly = Boolean(site) && site.owner === piece.side && repairSite(site, piece);"
OWNER_NEW = "    const friendly = Boolean(site) && repairSite(site, piece); // MUTANT M-3: the owner term removed (PB-1027 battery)"

FIGHT_OLD = "    if (!friendly || moving || fighting || dryNoRepair) {"
FIGHT_NEW = "    if (!friendly || moving || dryNoRepair) { // MUTANT M-4: the fighting term removed (PB-1027 battery)"

MOVE_OLD = "    const moving = Array.isArray(piece.path) && piece.path.length > 0;"
MOVE_NEW = "    const moving = false; // MUTANT M-5: the moving term neutralized (PB-1027 battery)"

# (name, file, old anchor, new text, expected red arm set - EXACT)
MUTANTS = [
    ("M-1-cap-off", MOVE_REL, CAP_OLD, CAP_NEW, ["A"]),
    ("M-2-sea-branch-widened", MOVE_REL, SEA_OLD, SEA_NEW, ["B"]),
    ("M-3-owner-check-off", MOVE_REL, OWNER_OLD, OWNER_NEW, ["C"]),
    ("M-4-fighting-term-off", MOVE_REL, FIGHT_OLD, FIGHT_NEW, ["D"]),
    ("M-5-moving-term-off", MOVE_REL, MOVE_OLD, MOVE_NEW, ["E"]),
]


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def run_leg(cmd, env_extra, timeout=600):
    """One leg in a fresh process. OPENCHQ_DATA is cleared so the real account database is
    never opened; the caller controls OPENCHQ_NODES_ONLY per leg."""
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
    # PB-803: no row may edit a node it grades. Every row carries the product step file.
    refuse_self_mutation("pb1027_sea_unit_repair_dock_space_characterization_mutants", PINS, MUTANTS)

    baseline = dirty_set()
    print("dirty(before)=%d %s" % (len(baseline), " ".join(baseline) if baseline else "(clean)"),
          flush=True)
    if baseline:
        print("the tree is not clean before the battery - mutants prove nothing")

    rows = []
    # M0: the control - the pin green through both legs on the clean tree, no arms, and the
    # pin's own token on the standalone leg.
    s_rc, s_out = run_standalone(PINS[0])
    i_rc, i_out = run_in_suite(PINS[0])
    s_arms, i_arms = standalone_arms(s_out), insuite_arms(i_out)
    token = re.search(r"^PB1027_SEA_REPAIR_DOCK_ONLY_OK.*$", s_out, re.M)
    m0_ok = (s_rc == 0 and i_rc == 0 and not s_arms and not i_arms and token is not None)
    rows.append(("M0-clean-tree", "PASS" if m0_ok else "FAIL(GREEN REQUIRED)", 0,
                 "standalone rc=%s arms=%s token=%s\n%s\nin-suite rc=%s arms=%s\n%s"
                 % (s_rc, s_arms, token.group(0) if token else "MISSING", s_out,
                    i_rc, i_arms, i_out)))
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
    print("PB1027_MUTANTS " + ("OK" if ok else "FAIL"))
    for row_name, verdict, rc, out in rows:
        print("%-30s %s" % (row_name, verdict.split(" | ")[0]))
        if " | " in verdict:
            print("    " + verdict.split(" | ", 1)[1])
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())