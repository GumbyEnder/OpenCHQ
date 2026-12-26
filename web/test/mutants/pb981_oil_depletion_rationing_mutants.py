#!/usr/bin/env python3
"""PB-981 mutant battery - let a depleted side's uncovered piece fill anyway, and the pin must
red by name and exactly.

PB-981's subject is billPieceMeters (web/server/resources.mjs:736): when a side's oil cannot cover
all of its ORDERED pieces, the bill charges them one at a time against the live wallet that is left
after the standing terms (the settleOil header: "PB-670 then charges the ordered pieces one at a
time against what is left, which is what the original's 15f4:0d7e does"), and the first piece it
cannot cover is the one that flags (bit 0) and gets no fill. The rule is ECONOMY.md's "Per-round
order of events (the shortage order)" step 4: "5 per moving piece per pass (4798), plus the per-kind
allowance DS:0x19a6[kind] for kinds < 5 (4803) ... When a charge cannot be paid the routine returns
1, the side is flagged, and that piece gets no movement budget."

Which piece the bill reaches FIRST is not graded here and not by the pin: the exe's visit order is
the shuffled 0x0de2 table (FUN_15f4_0608 shoves 0x1e4 random transpositions through 0xd7e; a per-pass
PRNG permutation the port does not share, docs/re/MOVEMENT.md:129-150), and the port's bill walks
match.pieces array order instead (R-29 / PB-686 lineage - cited as an existing row, not minted). The
pin grades the ORDER-FREE OUTCOME - exactly one fills, exactly one flags, the side goes short - in
both list orders; this battery's one mutant attacks the depletion-specific dry gate, not the order.

The AC1 census on base 25b6e1f9 measured the depletion boundary dark: `meterDry` is asserted in
exactly four node files (pb670_meter, pb675_fill_after_pass, pb696_step_cost_row,
pb910_lastout_slot_guard) and none of them puts two ORDERED pieces of the same kind on a side whose
wallet covers the first and not the second - pb670's dry arms are single-piece (its two-piece arm
runs at reserve 3000, no boundary crossed), pb675 grades the pass-end fill, pb696 grades terrain
step cost, pb910 grades the lastOut slot; t033_oil §3 runs held=0 so BOTH pieces flag and grades the
movement outcome, never the per-piece boundary; pb939 grades the cross-round crossing, single piece
per crossing; and the unmerged siblings (pb850/pb851/pb854/pb858/pb861/pb864/pb960/pb965) carry no
two-ordered-pieces wallet-depletion arm. So no pin reads the depletion outcome when one wallet
depletes across two ordered pieces. The rung is dark.

The pin that grades the seam is web/test/nodes/pb981_oil_depletion_rationing.mjs; tests-only, zero
product bytes - the mutant mutates a product file (resources.mjs) and restores it byte-for-byte (AC3's
md5 proof), and the restored md5 literal is printed on its own line before the comparison (the
#19018 nit shape: a match backed by a visible value, not a bare token). The header carries the
shipped sha and the pre-run dirty count per the #19283/#19284 rule, and the post-run dirty count is
printed so the "dirty=0" claim is a value on the record, not a bare token.

ONE mutant, and the arm set it must red, as measured on this pin:

  M-2-dry-fills-depleted     the dry gate is dropped, so a piece the wallet cannot cover still
                             charges its allowance and fills -> the depleted second piece fills and
                             the both-flag floor fills ->
                             (p981-deplete-second-flags) + (p981-deplete-both-flag)

Why this mutant: M-2 grades the depletion-specific application of the dry gate: when the FIRST piece
depletes the wallet, the second must flag; dropping the gate lets it fill. The reshaped second-flags
arm (sorted, order-free) and the both-flag floor redden, 1:1. The funded control and the
reverse-order control stay green: a funded side never hits the gate, and the reverse arm compares the
two list orders to EACH OTHER, so a gate that mis-fills in both orders moves them together and
leaves them equal. HONEST DISCLOSURE - M-2's anchor text (`if (wallet <= 0)`) overlaps pb670's
M-2-dry-fills, which mutates the same product line; but the FACT differs: pb670's M-2 reddens a
SINGLE dry piece filling (PB670-dry, reserve 7), while M-2 here reddens a wallet-DEPLETED second
piece and the both-flag floor filling - a rung pb670 (single piece, no cross-piece depletion) and
pb939 (cross-round) do not pin. The two batteries grade different pins, so the shared anchor is a
mechanical coincidence, not a duplicate grade.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's arms
are exactly the set the mutant declares - not a token found anywhere in the output, because a
battery that credits a substring signs a mutant that reds every arm.

Usage:  python3 web/test/mutants/pb981_oil_depletion_rationing_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after the mutated file is concerned; each mutant is restored
byte-for-byte and the mutated file's md5 must be identical after restore.
"""
import hashlib
import pathlib
import re
import subprocess
import sys

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb981_oil_depletion_rationing_mutants", env_prefix="PB981")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb981_oil_depletion_rationing.mjs"
RES = "web/server/resources.mjs"

# M-2's anchor is the dry gate, 6/8/8/6-space indented, verified count==1 at cut time (`if (wallet
# <= 0) {` appears once in resources.mjs), so no battery anchor overlaps this block by accident.
ANCHOR_M2 = """      if (wallet <= 0) {
        piece.meterDry = true;
        continue;
      }"""

# M-2 drops the dry gate: a piece whose 5-base charge drove the wallet to zero no longer skips the
# fill - it charges the allowance anyway (wallet clamps to zero, short stays set) and fills its meter.
# The depleted second piece and the both-flag floor fill, so those two arms red; the funded control
# stays green (a funded side never hits the gate) and the reverse-order control stays green (it
# compares the two list orders to each other, and the mis-fill moves both together).
ANCHOR_M2_MUTANT = """      if (false && wallet <= 0) { // PB-981 M-2: a depleted side's second piece fills
        piece.meterDry = true;
        continue;
      }"""

MUTANTS = [
    ("M-2-dry-fills-depleted", RES, ANCHOR_M2, ANCHOR_M2_MUTANT,
     ["p981-deplete-second-flags", "p981-deplete-both-flag"]),
]

refuse_self_mutation("pb981_oil_depletion_rationing", PIN, MUTANTS)


def run_pin():
    proc = subprocess.run(
        ["node", "web/test/nodes/_only.mjs", "pb981_oil_depletion_rationing.mjs"],
        cwd=str(ROOT_DIR), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (the pin throws one Error naming every failed arm)."""
    return re.findall(r"\((p981-[a-z0-9-]+)\)", out)


def main():
    baseline = dirty_set()
    print("dirty(before)=%d" % len(baseline))
    rows = []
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
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_pin()
        finally:
            target.write_bytes(original)
            restored_bytes = target.read_bytes()
            restored = restored_bytes == original
            restored_md5_hex = hashlib.md5(restored_bytes).hexdigest()
            # The restored literal on its own line BEFORE the comparison (#19018 nit shape), with
            # the comparison itself printed on the line (#19283/#19284 rule): a match backed by a
            # visible value, not a bare token.
            print("md5 %s pre=%s restored=%s equal=%s" % (rel, original_md5, restored_md5_hex,
                                                          str(restored_md5_hex == original_md5).lower()))
            restored_md5 = restored_md5_hex == original_md5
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

    after = dirty_set()
    print("dirty(after)=%d" % len(after))
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows), encoding="utf-8")
        print("\nlog " + LOG)
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB981_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())