#!/usr/bin/env python3
"""PB-960 mutant battery - GUARD battery for the economy buy era-roster wire door: pull the one
piece out of the roster check, and the pin must red.

PB-960's subject is the era-restricted unit availability of Manual p.27-32 at the wire door. The
shop hides the rows an era does not sell (shop.mjs reads config `rosters`), but economy.buy() never
read the roster itself, so a hand-made 1918 tank buy POST landed for -20000 while the UI hid the
row (#18979, escalated by @game during PB-955 and filed by the PM as PB-960). This card adds the
gate inside buy() - right after the domain resolution, above the placement, money and record-table
tests (gate contract #19064 item 4), so a refused buy spends nothing and spawns nothing - and the
battery proves the gate is load-bearing in BOTH directions.

Scope per the amendment (#19063) and the gate contract (#19064): the pin is the WIRE DOOR only -
all nine arms grade buyOp -> buy over two bot wars. Refused arms (3): 1918 + tank/aircraft/carrier.
Admitted arms (6): 1918 + infantry/cruiser/submarine and 1942 + tank/aircraft/carrier. The phantom
nuke/SDI arms are dropped (#19060 census): nuke is refused at economy.mjs:331 above the era gate,
the tool door gates at late.mjs:651, satellites gate in satellite.mjs, and SDI is not a kind in
this tree.

The pin funds its seats through OPENCHQ_CONFIG - a copy of the tree's own config with ONLY
startPool raised - so the refusals can LAND on an unfixed tree and the verify-first red carries
the real deltas (the #18979 probe was funded: 100000 -> 80000). VERIFY-FIRST at 25b6e1f9: the pin
reds on the unfixed base with the three funded refusals landing; log
/mnt/nas/host-ops/openchq/pb960/base-red-25b6e1f9.log.

The pin that grades the seam is web/test/nodes/pb960_economy_buy_era_door.mjs; the anchor below is
a string the shipped (fixed) code carries, so the mutant mutates the product file and restores it
byte-for-byte (AC3's md5 proof). The COMMIT for this card carries the product gate in economy.mjs;
the battery mutates THAT line and puts it back, so the committed fix is byte-identical before and
after.

Two mutants, and the arm sets they must red, as measured on this pin:

  M-1 buy-era-gate-off     buy()'s roster check refuses nothing (the #18979 hazard)
                         -> the three funded wire refusals LAND (-price, +1 piece each, the deltas
                            in the arm's own failure line) instead of the era sentence:
                            (pb960-era-wire-1918-tank-refused),
                            (pb960-era-wire-1918-aircraft-refused),
                            (pb960-era-wire-1918-carrier-refused).
                         The six admitted arms stay green: an in-era kind buys with or without
                         the gate.
  M-2 buy-era-gate-inverted the check refuses the IN-era kinds and admits the out-of-era ones
                         -> all nine arms red: every refused arm lands and every admitted arm is
                            refused with the era sentence:
                            (pb960-era-wire-1918-tank-refused),
                            (pb960-era-wire-1918-aircraft-refused),
                            (pb960-era-wire-1918-carrier-refused),
                            (pb960-era-wire-1918-infantry-admitted),
                            (pb960-era-wire-1918-cruiser-admitted),
                            (pb960-era-wire-1918-submarine-admitted),
                            (pb960-era-wire-1942-tank-admitted),
                            (pb960-era-wire-1942-aircraft-admitted),
                            (pb960-era-wire-1942-carrier-admitted).

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb960_economy_buy_era_door_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore. The pin drives the lobby
in-process against a throwaway OPENCHQ_WEB_DATA (the pin points it at its own temp dir before the
server modules are imported - db.mjs resolves it at import); no server, no real store. OPENCHQ_DATA
must point at the extract (the pin opens two real bot wars over it).
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb960_economy_buy_era_door_mutants", env_prefix="PB960")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb960_economy_buy_era_door.mjs"

# The gate as shipped (unique: no other line in economy.mjs reads rosterFor; the identical-shaped
# checks in late.mjs and satellite.mjs are other files and other variables).
GATE_ANCHOR = (
    "  if (!rosterFor(match.era).includes(unitKind)) return { error: `${unitKind} is not in this era.` };\n"
)
# M-1 - the gate refuses nothing: the #18979 hazard itself.
GATE_OFF = (
    "  if (false) return { error: `${unitKind} is not in this era.` }; // PB-960 M-1\n"
)
# M-2 - the gate inverts: in-era kinds refuse, out-of-era kinds land.
GATE_INVERTED = (
    "  if (rosterFor(match.era).includes(unitKind)) return { error: `${unitKind} is not in this era.` }; // PB-960 M-2\n"
)

REFUSED_ARMS = [
    "pb960-era-wire-1918-tank-refused",
    "pb960-era-wire-1918-aircraft-refused",
    "pb960-era-wire-1918-carrier-refused",
]
ADMITTED_ARMS = [
    "pb960-era-wire-1918-infantry-admitted",
    "pb960-era-wire-1918-cruiser-admitted",
    "pb960-era-wire-1918-submarine-admitted",
    "pb960-era-wire-1942-tank-admitted",
    "pb960-era-wire-1942-aircraft-admitted",
    "pb960-era-wire-1942-carrier-admitted",
]

MUTANTS = [
    ("M-1-buy-era-gate-off", "web/server/economy.mjs", GATE_ANCHOR, GATE_OFF, REFUSED_ARMS),
    ("M-2-buy-era-gate-inverted", "web/server/economy.mjs", GATE_ANCHOR, GATE_INVERTED,
     REFUSED_ARMS + ADMITTED_ARMS),
]


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb960_economy_buy_era_door.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((pb960-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    rows = []
    md5_evidence = []
    rc, out = run_pin()
    clean_ok = rc == 0
    rows.append((PIN + "-clean",
                 "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutant proves nothing" % PIN)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        original_md5 = hashlib.md5(original).hexdigest()
        md5_evidence.append("%s md5 before mutation: %s" % (rel, original_md5))
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            restored_md5_value = hashlib.md5(target.read_bytes()).hexdigest()
            md5_evidence.append("%s md5 after restore:  %s (identical: %s)" % (rel, restored_md5_value, restored_md5_value == original_md5))
            restored_md5 = restored_md5_value == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no arm named")
            else:
                missing = sorted(want - set(arms))
                extra = sorted(set(arms) - want)
                if missing:
                    reasons.append("no arm for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if not restored_md5:
                reasons.append("the md5 moved after restore")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> pin", verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows)
            + "\n\n=== md5 evidence\n" + "\n".join(md5_evidence))
    for line in md5_evidence:
        print(line)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB960_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
