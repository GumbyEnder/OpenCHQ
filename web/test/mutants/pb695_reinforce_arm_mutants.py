#!/usr/bin/env python3
"""PB-695 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb695_reinforce_arm.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                        untouched tree: green, ONE_CTX_OK
  M-1-arrival-byte-off         the arrival byte 'd' relaxed to 101 (3742)
                                                              -> PB695-arrival64
  M-2-dedupe-mask-off          the 0x2ff mask dropped to "any order" (3842)
                                                              -> PB695-mask100
  M-3-dedupe-pad-off           the (radius + 10) pad dropped to radius (3834)
                                                              -> PB695-dedupe-pad
  M-4-divert-cap-off           1701's `0x31 < strength` widened to `>=`     -> PB695-divert49
  M-5-neutral-floor-off        3831's `strength < 0x3d` lowered to nothing  -> PB695-floor61
  M-6-facility-exempt-off      the subtype-5 exemption dropped (3829-3833)  -> PB695-floor61
  M-7-chase-threshold-off      3775's `< 0x50` widened to `<=`              -> PB695-chase50
  M-8-stamp-off                the 0x100 stamp at the defence dispatch dropped (1773)
                                                              -> PB695-stamp

Usage:  python3 web/test/mutants/pb695_reinforce_arm_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb695_reinforce_arm_mutants", env_prefix="PB695")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb695_reinforce_arm.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

ARRIVAL_HEAD = "const ARRIVAL_STRENGTH = 0x64;"
ARRIVAL_MUTANT = "const ARRIVAL_STRENGTH = 0x65; // MUTANT M-1: the 'd' arrival byte relaxed"

MASK_HEAD = "    if ((order.mode & ORDER_SITE_MASK) !== ORDER_MARCH) continue;"
MASK_MUTANT = "    if (false) continue; // MUTANT M-2: the 0x2ff mask dropped"

PAD_HEAD = "  const radius = threatRadius(match, site, side) + DEDUPE_PAD;"
PAD_MUTANT = "  const radius = threatRadius(match, site, side); // MUTANT M-3: the +10 pad dropped"

DIVERT_HEAD = "  return Number(piece.strength) > DIVERT_STRENGTH;"
DIVERT_MUTANT = "  return Number(piece.strength) >= DIVERT_STRENGTH; // MUTANT M-4: 49 admitted"

FLOOR_HEAD = "        Number(piece.strength) < NEUTRAL_STRENGTH_FLOOR) {"
FLOOR_MUTANT = "        false) { // MUTANT M-5: the 0x3d floor dropped"

EXEMPT_HEAD = "    if (isNeutralSite(site) && siteTypeOf(site) !== FACILITY_SUBTYPE &&"
EXEMPT_MUTANT = "    if (isNeutralSite(site) && // MUTANT M-6: the subtype-5 exemption dropped"

CHASE_HEAD = "        const repath = Number(piece.strength) < CHASE_REPATH_BELOW; // 3775"
CHASE_MUTANT = "        const repath = Number(piece.strength) <= CHASE_REPATH_BELOW; // MUTANT M-7"

STAMP_HEAD = "            stampOrder(piece, ORDER_REINFORCE | ORDER_MOVING, site.id);"
STAMP_MUTANT = "            void 0; // MUTANT M-8: the 1773 stamp is dropped"

MUTANTS = [
    ("M-1-arrival-byte-off", BOT, ARRIVAL_HEAD, ARRIVAL_MUTANT, "PB695-arrival64"),
    ("M-2-dedupe-mask-off", BOT, MASK_HEAD, MASK_MUTANT, "PB695-mask100"),
    ("M-3-dedupe-pad-off", BOT, PAD_HEAD, PAD_MUTANT, "PB695-dedupe-pad"),
    ("M-4-divert-cap-off", BOT, DIVERT_HEAD, DIVERT_MUTANT, "PB695-divert49"),
    ("M-5-neutral-floor-off", BOT, FLOOR_HEAD, FLOOR_MUTANT, "PB695-floor61"),
    ("M-6-facility-exempt-off", BOT, EXEMPT_HEAD, EXEMPT_MUTANT, "PB695-floor61"),
    ("M-7-chase-threshold-off", BOT, CHASE_HEAD, CHASE_MUTANT, "PB695-chase50"),
    ("M-8-stamp-off", BOT, STAMP_HEAD, STAMP_MUTANT, "PB695-stamp"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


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

    for name, rel, old, new, marker in MUTANTS:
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
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB695_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
