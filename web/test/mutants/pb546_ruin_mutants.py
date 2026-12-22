#!/usr/bin/env python3
"""PB-546 mutant battery - the kept-row rule must FAIL when any half of it is removed.

PB-546 is the exe's shape (decompiled.c 12056-12057): a levelled site KEEPS its row, loses its
subtype (`type: 0`), and every consumer reads the loss through siteTypeOf/siteKindOf. Five rows,
one per way to put the old behaviour back:

  M-1 drop-restored        nukestrike removes the row again            -> pb546 (row arm)
  M-2 kind-only-clear      the write skips `type = 0`                  -> pb546 (type arm)
  M-3 switch-pool-by-kind  aftermath selects on `kind === "city"`      -> pb546 (switch arm)
  M-4 flash-no-type-test   the flash loses its `type !== 0` filter     -> pb546 (flash arm)
                                                                        + pb537 flash boundary arm
  M-5 unpack-forgets-ruin  the room store drops `sitesLevelled`        -> pb546 (resume arm)

M-2 is the load-bearing row: `sitetype.mjs` reads `type` BEFORE `kind`, so a kind-only clear looks
fixed on every string comparison and still pays, builds and paints as a city.

PB-897 re-anchor (batch 2): M-1/M-2 carry PB-568's `setOwner(match, site, null)` write into the
doom-loop anchor, and M-5 follows PB-710's loop-shaped levelled re-application in rooms.mjs (the
spread row it replaced is gone). Mutant semantics and the arms they red are unchanged.

"red as required" means rc != 0, a ONE_CTX_FAIL line, and the arm's own phrase in the output - a
skip, a throw, or a stray crash does not count.

Usage:  python3 web/test/mutants/pb546_ruin_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb546_ruin_mutants", env_prefix="PB546")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"

# (label, file, old, new, [(pin, phrase)])
ROWS = [
    (
        "M-1-drop-restored",
        "web/server/nukestrike.mjs",
        "    if (!caught) continue;\n"
        "    site.type = 0;\n"
        "    setOwner(match, site, null);\n"
        "    site.siteKind = siteKindOf(site);\n"
        "    doomed.push(site);\n"
        "  }\n",
        "    if (!caught) continue;\n"
        "    doomed.push(site);\n"
        "  }\n"
        "  if (doomed.length) match.sites = match.sites.filter((row) => !doomed.includes(row));\n",
        [("pb546_ruin_row.mjs", "the board kept every row")],
    ),
    (
        "M-2-kind-only-clear",
        "web/server/nukestrike.mjs",
        "    site.type = 0;\n"
        "    setOwner(match, site, null);\n"
        "    site.siteKind = siteKindOf(site);\n",
        "    setOwner(match, site, null);\n"
        "    site.siteKind = siteKindOf(site);\n",
        [("pb546_ruin_row.mjs", "the levelled row's type is the exe's cleared byte")],
    ),
    (
        "M-3-switch-pool-by-kind",
        "web/server/aftermath.mjs",
        '    .filter((site) => site && site.kind === "city" && site.type !== 0)\n',
        '    .filter((site) => site && site.kind === "city")\n',
        [("pb546_ruin_row.mjs", "a type-0 ruin must not be in the switch pool")],
    ),
    (
        "M-4-flash-no-type-test",
        "web/server/nukestrike.mjs",
        "    .filter((site) => site && site.type !== 0 && inDisc(at, site, fdist2))\n",
        "    .filter((site) => site && inDisc(at, site, fdist2))\n",
        [
            ("pb546_ruin_row.mjs", "a levelled site is in the flash list"),
            ("pb537_nuke_flash.mjs", "a site killed in R1 is in the flash list"),
        ],
    ),
    (
        "M-5-unpack-forgets-ruin",
        "web/server/rooms.mjs",
        "  applyCapitalSubtypes(match);\n"
        "  for (const site of match.sites || []) {\n"
        "    if (!site || !levelled.has(String(site.id))) continue;\n"
        "    site.type = 0;\n"
        '    site.siteKind = "";\n'
        "  }\n",
        "  applyCapitalSubtypes(match);\n",
        [("pb546_ruin_row.mjs", "a resumed ruin still carries the cleared type")],
    ),
]

CLEAN_PINS = ["pb546_ruin_row.mjs", "pb376_nuke_effects.mjs", "pb537_nuke_flash.mjs"]


def run_node(pin):
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), pin], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def patch_file(rel, old, new):
    path = ROOT_DIR / rel
    raw = path.read_bytes()
    before = raw.decode("utf-8")
    if before.count(old) != 1:
        raise RuntimeError("%s: expected exactly one %r, found %d" % (rel, old, before.count(old)))
    path.write_bytes(before.replace(old, new, 1).encode("utf-8"))
    return hashlib.md5(raw).hexdigest()


def restore_file(rel, raw_md5):
    subprocess.run(["git", "-C", str(ROOT_DIR), "checkout", "--", rel], check=True,
                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    now = hashlib.md5((ROOT_DIR / rel).read_bytes()).hexdigest()
    if now != raw_md5:
        raise RuntimeError("%s did not restore: %s != %s" % (rel, now, raw_md5))


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    print("worktree=%s" % ROOT_DIR)
    rows = []
    baseline = dirty_set()
    if baseline:
        print("FAIL pb546_ruin_mutants :: tree is dirty before the battery: %s" % "; ".join(baseline))
        return 1

    try:
        for pin in CLEAN_PINS:
            rc, out = run_node(pin)
            ok = rc == 0 and "ONE_CTX_OK" in out
            rows.append(("clean-" + pin, ok, "rc=%d %s" % (rc, out.strip().splitlines()[-1] if out.strip() else "")))

        for label, rel, old, new, pins in ROWS:
            raw_md5 = patch_file(rel, old, new)
            try:
                for pin, phrase in pins:
                    rc, out = run_node(pin)
                    red = rc != 0 and "ONE_CTX_FAIL" in out and phrase in out
                    tail = [ln for ln in out.strip().splitlines() if "ONE_CTX_" in ln]
                    rows.append((label + "-" + pin, red, "rc=%d %s" % (rc, tail[-1] if tail else "")))
            finally:
                restore_file(rel, raw_md5)
    except Exception as exc:  # noqa: BLE001 - a battery that cannot run says so in its own words
        print("FAIL pb546_ruin_mutants :: %s: %s" % (type(exc).__name__, exc))
        return 1

    after = dirty_set()
    if after != baseline:
        print("FAIL pb546_ruin_mutants :: tree changed after the battery: %s" % "; ".join(after))
        return 1

    failed = [r for r in rows if not r[1]]
    for name, ok, detail in rows:
        print("%s %s :: %s" % ("PASS" if ok else "FAIL", name, detail))
    if failed:
        print("FAIL pb546_ruin_mutants :: %d/%d rows" % (len(failed), len(rows)))
        return 1
    print("PB546_RUIN_MUTANTS OK %d/%d" % (len(rows), len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
