#!/usr/bin/env python3
"""PB-671 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb671_facility_pass.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                     untouched tree: green, ONE_CTX_OK
  M-1-reserve-gate-off      the dry-reserve test dropped (0x1446 == 0, 107e:1259)
                                                                   -> PB671-funded
  M-2-filter-widened        subtype >= 5 widened to every subtype (resolve_combat 2921)
                                                                   -> PB671-order
  M-3-era-gate-off          the era test dropped (1 < 0x19e, 3b5e:3208)
                                                                   -> PB671-era
  M-4-headroom-off          the two-slot `1 < local_e` test dropped (107e:1257)
                                                                   -> PB671-headroom
  M-5-claim-off             the `(e814 & 2) == 0` claim exclusion dropped (2919-2924)
                                                                   -> PB671-claim
  M-6-null-claim-off        the 2330 null-mission claim dropped (2318-2331)
                                                                   -> PB671-claim-null
  M-7-in-floor-off          In's `max(wells, 1)` floor dropped (4704-4710, 5068-5072)
                                                                   -> PB671-in-floor
  M-8-out-1246-minus-dropped the single free capital inside 1246 dropped, so Out is 50 short
                            at two capitals (4721-4723)            -> PB671-out-1246

Usage:  python3 web/test/mutants/pb671_facility_pass_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb671_facility_pass_mutants", env_prefix="PB671")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb671_facility_pass.mjs"
RUNNER = "web/test/run-one-node.mjs"
BOT = "web/server/bot.mjs"

RESERVE_HEAD = "  if (!words.dry) return 0; // 1259: the reserve is 0\n"
RESERVE_MUTANT = "  if (false) return 0; // MUTANT M-1: the dry-reserve gate is dropped\n"

FILTER_HEAD = ("    site && isNeutralSite(site) && siteTypeOf(site) >= FACILITY_SUBTYPE &&\n"
               "    !claimedCells.has(cellKey(site)));\n")
FILTER_MUTANT = ("    site && isNeutralSite(site) && siteTypeOf(site) >= 0); "
                 "// MUTANT M-2: every subtype\n")

ERA_HEAD = "  if (!(eraIndexOf(match) > 1)) return 0; // 3208: only when 0x19e > 1\n"
ERA_MUTANT = "  if (false) return 0; // MUTANT M-3: the era gate is dropped\n"

HEADROOM_HEAD = "  if (!(Number(localE) > 1)) return 0;\n"
HEADROOM_MUTANT = "  if (false) return 0; // MUTANT M-4: the two-slot headroom test is dropped\n"

CLAIM_HEAD = "    !claimedCells.has(cellKey(site)));\n"
CLAIM_MUTANT = "    true); // MUTANT M-5: the claim-bit exclusion is dropped\n"

NULL_HEAD = "    recordTurnClaim(match, side, best.site);\n"
NULL_MUTANT = "    // MUTANT M-6: the 2330 null-mission claim is dropped\n"

RESOURCES = "web/server/resources.mjs"

IN_FLOOR_HEAD = "  const countedWells = Math.max(minWells, fields);\n"
IN_FLOOR_MUTANT = "  const countedWells = fields; // MUTANT M-7: the 200 floor is dropped\n"

SITETYPE = "web/server/sitetype.mjs"
OUT_1246_HEAD = "  return cities + Math.max(0, capitals - 1);\n"
OUT_1246_MUTANT = "  return cities + Math.max(0, capitals - 2); // MUTANT M-8: the 1246 -1 term dropped\n"

MUTANTS = [
    ("M-1-reserve-gate-off", BOT, RESERVE_HEAD, RESERVE_MUTANT, "PB671-funded"),
    ("M-2-filter-widened", BOT, FILTER_HEAD, FILTER_MUTANT, "PB671-order"),
    ("M-3-era-gate-off", BOT, ERA_HEAD, ERA_MUTANT, "PB671-era"),
    ("M-4-headroom-off", BOT, HEADROOM_HEAD, HEADROOM_MUTANT, "PB671-headroom"),
    ("M-5-claim-off", BOT, CLAIM_HEAD, CLAIM_MUTANT, "PB671-claim"),
    ("M-6-null-claim-off", BOT, NULL_HEAD, NULL_MUTANT, "PB671-claim-null"),
    ("M-7-in-floor-off", RESOURCES, IN_FLOOR_HEAD, IN_FLOOR_MUTANT, "PB671-in-floor"),
    ("M-8-out-1246-minus-dropped", SITETYPE, OUT_1246_HEAD, OUT_1246_MUTANT, "PB671-out-1246"),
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
    print("\nPB671_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
