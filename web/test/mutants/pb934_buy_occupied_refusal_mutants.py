#!/usr/bin/env python3
"""PB-934 mutant battery - break the occupied-cell refusal, and the pin must red.

PB-934's subject is the Buy panel's refusal of an occupied friendly city and what that refusal
costs (card #18595, seam (a); the 2026-12-23 live playtest verified the refusal at Reykjavik;
Manual p.28 one-unit-per-city-tile). The verify-first survey on base 2f4e5676 found the refusal
TEXT pinned (economy.mjs node L137-141, t021_layers) but the economic contract unpinned: no
assertion anywhere ties the occupied refusal to "no cash, no piece, no serial", the stack rule
was never pinned against the production cooldown's ordering, the cross-layer escape was never
pinned as charged-once, and ZERO mutant batteries touch the occupied branch of placement.mjs or
buy()'s refusal ordering. The pin is web/test/nodes/pb934_buy_occupied_refusal.mjs (arms a-e).

Five mutants, and the arms each one must red, as designed against the pin:

  M-1-occupied-sentence-off   placement.mjs's claim-branch stack check never fires -> arms a + b:
                              arm a reds on "the refusal must be the stack rule" (the cell now
                              reads as unbaseable, "cannot base an infantry"), arm b reds on both
                              the stack sentence and the cooldown sentence (the tired city's
                              "ready at round" now answers in the stack rule's place).
  M-2-charge-before-placement economy.mjs hoists `seat.cash -= price` above the canPlace door ->
                              arm a ONLY: the refusal still answers with the right sentence and
                              adds no piece, but the purse has already moved ("a refused purchase
                              must not spend"). Arms b/c/d/e never assert cash on a refusal, or
                              ride the success path where the moved line still charges once.
  M-3-serial-on-refusal       economy.mjs bumps `seat.bought` on the refusal return -> arm d ONLY:
                              the counter steps on a buy that spent nothing, and the next legal
                              purchase mints an id with a hole in the serial.
  M-4-layer-blind-occupied    placement.mjs's occupiedSet stops comparing layers -> arms c + e:
                              the plane is refused at the tank's city ("a plane may base where a
                              ground unit stands" reds) and the air mask byte drops to 0.
  M-5-mask-offers-stack       placement.mjs's wartime mask loop stops skipping taken cells ->
                              arms a + b + d + e: the ground mask offers the held cell, so the
                              buy it enables is accepted (arms a/d red on the acceptance), the
                              tired city's refusal turns into the cooldown sentence (arm b), and
                              the ground mask byte reads 1 (arm e). Arm c rides the air mask,
                              whose taken set is empty either way, and stays green.

The clean tree is graded first (must be green). "red as required" means rc != 0 AND the pin's
arms are exactly the set the mutant declares - not a token found anywhere in the output,
because a battery that credits a substring signs a mutant that reds every arm.

The pin is a run(ctx) module, so the battery drives it through a scratch driver (written to a
throwaway OPENCHQ_WEB_DATA dir, removed after the run) that collects ctx.fail messages and
exits 1 with one ARMFAIL line per failed assertion. No server, no store, no browser.

Usage:  python3 web/test/mutants/pb934_buy_occupied_refusal_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; each mutant is restored byte-for-byte and the mutated
file's md5 must be identical after restore.
"""
import hashlib
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb934_buy_occupied_refusal_mutants", env_prefix="PB934")
assert WT is not None
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

PIN = "web/test/nodes/pb934_buy_occupied_refusal.mjs"
PLACEMENT = "web/server/placement.mjs"
ECONOMY = "web/server/economy.mjs"

# The claim branch's stack check, one line: the peace branch carries an `own &&` prefix and the
# generic occupied branch sits behind a different shape, so this exact line occurs once.
OCCUPIED_CHECK = '      if (occupiedSet(match, layer).has(cx + "," + cy)) {'

# The layer comparison inside occupiedSet, 4-space indented - the one place layerOf is compared
# against a piece's own layer.
LAYER_CHECK = "    if (layerOf(piece) !== layer) continue;"

# The wartime mask loop's taken-cell skip, with its comment: the peace branch carries the bare
# line without the comment, so the pair is unique.
MASK_TAKEN = (
    "      // Only a piece on the SAME layer makes the cell unavailable.\n"
    '      if (taken.has(cx + "," + cy)) continue;'
)

# buy()'s placement door through its charge (economy.mjs:364-374), verbatim - the canPlace line
# occurs once and the block it opens ends at the single `seat.cash -= price;`.
CHARGE_BLOCK = """  const placement = canPlace(match, side, unitKind, cx, cy, board, { allowUnreadySite });
  if (placement.error) return { error: placement.error, site: placement.site ? placement.site.id : null };

  if (!Number.isFinite(seat.cash) || seat.cash < price) {
    return { error: `Not enough in ${side}'s pool for a ${unitKind}.` };
  }
  // PB-499: money first, then the shared record table - the exe's confirm posts 0x003 before it
  // asks the finder for a slot (:25079 then :25086). No record, no charge.
  const capped = unitCapRefusal(match, unitKind);
  if (capped) return { error: capped };
  seat.cash -= price;"""

# The same block with the charge hoisted above the placement door (the line MOVED, not copied:
# the success path still charges once, so only a refusal can tell the mutant apart).
CHARGE_BEFORE = """  // MUTANT M-2: the charge rides before the placement door - a refused buy spends anyway.
  seat.cash -= price;
  const placement = canPlace(match, side, unitKind, cx, cy, board, { allowUnreadySite });
  if (placement.error) return { error: placement.error, site: placement.site ? placement.site.id : null };

  if (!Number.isFinite(seat.cash) || seat.cash < price) {
    return { error: `Not enough in ${side}'s pool for a ${unitKind}.` };
  }
  const capped = unitCapRefusal(match, unitKind);
  if (capped) return { error: capped };"""

REFUSAL_RETURN = "  if (placement.error) return { error: placement.error, site: placement.site ? placement.site.id : null };"

MUTANTS = [
    (
        "M-1-occupied-sentence-off", PLACEMENT, OCCUPIED_CHECK,
        '      if (false) { // MUTANT M-1: the stack rule never fires; the held cell reads as unbaseable',
        ["a", "b"],
    ),
    (
        "M-2-charge-before-placement", ECONOMY, CHARGE_BLOCK, CHARGE_BEFORE,
        ["a"],
    ),
    (
        "M-3-serial-on-refusal", ECONOMY, REFUSAL_RETURN,
        "  if (placement.error) { seat.bought = Number(seat.bought || 0) + 1; return { error: placement.error, site: placement.site ? placement.site.id : null }; } // MUTANT M-3: the refusal eats a serial",
        ["d"],
    ),
    (
        "M-4-layer-blind-occupied", PLACEMENT, LAYER_CHECK,
        "    if (false) continue; // MUTANT M-4: every piece occupies every layer",
        ["c", "e"],
    ),
    (
        "M-5-mask-offers-stack", PLACEMENT, MASK_TAKEN,
        "      // Only a piece on the SAME layer makes the cell unavailable.\n"
        '      if (false) continue; // MUTANT M-5: the mask offers the held cell to the same layer',
        ["a", "b", "d", "e"],
    ),
]

DRIVER = """\
// PB-934 scratch driver: run ONE run(ctx) node guard, collect its fail() messages, exit 1.
// Written into the throwaway OPENCHQ_WEB_DATA dir by the battery; never committed.
const [target] = process.argv.slice(2);
const mod = await import(target);
const lines = [];
try {
  await mod.run({ fail: (msg) => lines.push("ARMFAIL " + msg) });
} catch (err) {
  lines.push("THROWN: " + (err && err.message ? err.message : String(err)));
}
if (lines.length) {
  for (const line of lines) console.log(line);
  process.exit(1);
}
console.log("ONE_OK " + target);
"""


def run_pin():
    scratch = pathlib.Path(tempfile.mkdtemp(prefix="pb934-web-data-"))
    try:
        driver = scratch / "driver.mjs"
        driver.write_text(DRIVER)
        target = (ROOT_DIR / PIN).resolve().as_uri()
        env = dict(os.environ)
        env["OPENCHQ_WEB_DATA"] = str(scratch)
        env.setdefault("OPENCHQ_DATA", "/mnt/nas/Projects/Command HQ/modern/extracted")
        proc = subprocess.run(
            ["node", str(driver), target],
            cwd=str(ROOT_DIR), env=env, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, timeout=180,
        )
        return proc.returncode, proc.stdout
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own arms, in output order (one ARMFAIL line per failed assertion)."""
    return re.findall(r"ARMFAIL pb934 arm ([a-e])", out)


def main():
    baseline = dirty_set()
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
            restored = target.read_bytes() == original
            restored_md5 = hashlib.md5(target.read_bytes()).hexdigest() == original_md5
            drift = dirty_set() != baseline
        arms = failed_arms(out)
        want = set(arms_wanted)
        red_ok = rc != 0 and set(arms) == want
        if red_ok and restored and restored_md5 and not drift:
            verdict = "PASS(red arm " + " + arm ".join(arms_wanted) + ")"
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
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-46s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB934_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())