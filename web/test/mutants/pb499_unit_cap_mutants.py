#!/usr/bin/env python3
"""PB-499 mutant battery - break the shared unit-table caps.

Subject: web/test/nodes/pb499_unit_cap.mjs, driven through web/test/run-one-node.mjs in the
worktree under test. No HTTP.

Rows (the declared red set is the arm label the node's first failing line names):

  clean                     the untouched tree: green, ONE_CTX_OK
  M-1-count-one-seat        the count keeps only BLUE's records (a per-seat table)   -> (c)
  M-2-one-cap-for-all       air reads the 100-record land+sea cap                    -> (d)
  M-3-satellites-uncapped   the class-6/7 table always reports room                  -> (e)
  M-4-economy-cap-first     economy.buy asks the table before the purse              -> (f)
  M-5-recon-cap-first       buySatellite asks the table before the purse             -> (f)
  M-6-killer-cap-first      buyKiller asks the table before the purse                -> (f)

M-2 also breaks the satellite half of the mapping, but fail() throws and the node aborts at its
first red, so one run can only show (d); M-3 grades the satellite table on its own.

Usage:  python3 web/test/mutants/pb499_unit_cap_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb499_unit_cap_mutants", env_prefix="PB499UC")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb499_unit_cap.mjs"
RUNNER = "web/test/run-one-node.mjs"
UNITCAP = "web/server/unitcap.mjs"
ECONOMY = "web/server/economy.mjs"
SATELLITE = "web/server/satellite.mjs"

MUTANTS = [
    (
        # The exe's finder scans a table whose records carry only owner bits; a port that counted
        # the buyer's own side would let BLUE buy into a table RED has already filled.
        "M-1-count-one-seat", UNITCAP,
        "  return pieces.filter((piece) => piece && capClassOf(piece.kind) === capClass).length;\n",
        "  return pieces.filter((piece) => piece && piece.side === \"blue\" && capClassOf(piece.kind) === capClass).length; // MUTANT M-1\n",
        ["c"],
    ),
    (
        # Three literal caps, not one. Mapping air and satellites onto the land+sea table is the
        # plausible refactor the exe forbids (30 at 0x1364, 10 at 0xf54).
        "M-2-one-cap-for-all", UNITCAP,
        "  if (AIR_KINDS.has(name)) return \"air\";\n  if (SPECIAL_KINDS.has(name)) return \"special\";\n",
        "  if (AIR_KINDS.has(name)) return \"landSea\"; // MUTANT M-2: one cap for every class\n  if (SPECIAL_KINDS.has(name)) return \"landSea\"; // MUTANT M-2\n",
        ["d"],
    ),
    (
        # The satellite table is the one class whose records live outside match.pieces; a count
        # that forgets them lets both seats buy past the exe's 10.
        "M-3-satellites-uncapped", UNITCAP,
        "    const sats = Array.isArray(match.satellites) ? match.satellites : [];\n    return sats.filter((sat) => sat && SPECIAL_KINDS.has(String(sat.kind))).length;\n",
        "    return 0; // MUTANT M-3: the satellite table always reports room\n",
        ["e"],
    ),
    (
        # The exe's confirm posts 0x003 (money) at :25079 before it asks the finder at :25084, so a
        # broke seat with a full table must hear the pool. Asking the table first passes every funded
        # arm above and is the exact order flip arm (f) exists to red.
        "M-4-economy-cap-first", ECONOMY,
        "  if (!Number.isFinite(seat.cash) || seat.cash < price) {\n    return { error: `Not enough in ${side}'s pool for a ${unitKind}.` };\n  }\n  // PB-499: money first, then the shared record table - the exe's confirm posts 0x003 before it\n  // asks the finder for a slot (:25079 then :25086). No record, no charge.\n  const capped = unitCapRefusal(match, unitKind);\n  if (capped) return { error: capped };\n  seat.cash -= price;\n",
        "  const capped = unitCapRefusal(match, unitKind); // MUTANT M-4: the cap is asked first\n  if (capped) return { error: capped };\n  if (!Number.isFinite(seat.cash) || seat.cash < price) {\n    return { error: `Not enough in ${side}'s pool for a ${unitKind}.` };\n  }\n  seat.cash -= price;\n",
        ["f"],
    ),
    (
        # Same pair, the recon satellite's door: a full 10-record table plus an empty purse must
        # answer with the purse, never "Too many units".
        "M-5-recon-cap-first", SATELLITE,
        "  if (!Number.isFinite(Number(seat.cash)) || Number(seat.cash) < price) {\n    return { error: `Not enough in ${side}'s pool for a recon satellite.` };\n  }\n  // PB-499: the exe's 10-record class-6/7 table is shared by both kinds and both seats (:8127).\n  const capped = unitCapRefusal(match, KIND);\n  if (capped) return { error: capped };\n  seat.cash = Number(seat.cash) - price;\n",
        "  const capped = unitCapRefusal(match, KIND); // MUTANT M-5: the cap is asked first\n  if (capped) return { error: capped };\n  if (!Number.isFinite(Number(seat.cash)) || Number(seat.cash) < price) {\n    return { error: `Not enough in ${side}'s pool for a recon satellite.` };\n  }\n  seat.cash = Number(seat.cash) - price;\n",
        ["f"],
    ),
    (
        # And the killer's door, the second half of the same class-6/7 pair.
        "M-6-killer-cap-first", SATELLITE,
        "  if (!Number.isFinite(Number(seat.cash)) || Number(seat.cash) < price) {\n    return { error: `Not enough in ${side}'s pool for a satellite killer.` };\n  }\n  // PB-499: the killer is type 7 in the same 10-record table as the recon satellite (:8127).\n  const capped = unitCapRefusal(match, KILLER);\n  if (capped) return { error: capped };\n  seat.cash = Number(seat.cash) - price;\n",
        "  const capped = unitCapRefusal(match, KILLER); // MUTANT M-6: the cap is asked first\n  if (capped) return { error: capped };\n  if (!Number.isFinite(Number(seat.cash)) || Number(seat.cash) < price) {\n    return { error: `Not enough in ${side}'s pool for a satellite killer.` };\n  }\n  seat.cash = Number(seat.cash) - price;\n",
        ["f"],
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb499:\s+\(([^)]+)\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        if rc != 0 and arms == want and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm line")
            elif arms != want:
                reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB499UC_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
