#!/usr/bin/env python3
"""PB-537 R2 mutant battery - the blast flash must ride the event over the SITE table, stay cosmetic, and reach the page.

Subject: web/test/nodes/pb537_nuke_flash.mjs, driven through web/test/run-one-node.mjs in the
worktree under test.

Rows:
  clean               the untouched tree: green, ONE_CTX_OK
  M-1-no-flash        the strike stops computing the list              -> red on the d^2 25 survivor arm
  M-2-flash-too-wide  the flash threshold gains 4 (d^2 32 comes in)    -> red on the d^2 32 arm
  M-3-page-blind      app.js stops starting the flash from the event   -> red on the page arm

PB-897 re-anchor (batch 2): M-1/M-2 follow the post-PB-546 flash read - the array is `sitesAfterBlast`
and the filter carries the exe's 12210 `site.type !== 0` test. Mutant semantics and arms unchanged.

Usage:  python3 web/test/mutants/pb537_nuke_flash_mutants.py [--worktree PATH] [--log PATH]
The tree must be clean before and after; each mutant is restored byte-for-byte.
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb537_nuke_flash_mutants", env_prefix="PB537FLASH")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb537_nuke_flash.mjs"
RUNNER = "web/test/run-one-node.mjs"
STRIKE_FILE = "web/server/nukestrike.mjs"
APP = "web/public/app.js"

LIST_OLD = """  const fdist2 = flashDist2();
  const sitesAfterBlast = Array.isArray(match.sites) ? match.sites : [];
  const flash = fdist2 === null ? [] : sitesAfterBlast
    .filter((site) => site && site.type !== 0 && inDisc(at, site, fdist2))"""
LIST_NEW = """  const fdist2 = flashDist2();
  const sitesAfterBlast = Array.isArray(match.sites) ? match.sites : [];
  const flash = []; // MUTANT M-1: the strike computes no flash list
  if (false) sitesAfterBlast
    .filter((site) => site && site.type !== 0 && inDisc(at, site, fdist2))"""
WIDE_OLD = "    .filter((site) => site && site.type !== 0 && inDisc(at, site, fdist2))"
WIDE_NEW = "    .filter((site) => site && site.type !== 0 && inDisc(at, site, fdist2 + 4)) // MUTANT M-2: the flash disc is too wide"
PAGE_OLD = '        if (event.type === "nuke" && Array.isArray(event.flash)) startBlastFlash(event);'
PAGE_NEW = '        // MUTANT M-3: the page ignores the flash list'

MUTANTS = [
    ("M-1-no-flash", STRIKE_FILE, LIST_OLD, LIST_NEW,
     "a surviving site at d^2 = 25 is missing from the flash list"),
    ("M-2-flash-too-wide", STRIKE_FILE, WIDE_OLD, WIDE_NEW,
     "a d^2 = 32 site is in the flash list"),
    ("M-3-page-blind", APP, PAGE_OLD, PAGE_NEW,
     "app.js does not start the blast flash from the nuke event's own list"),
]


def run_node():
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
    rows.append(("clean", "PASS" if clean_ok else "FAIL(rc=%s)" % rc, out))
    if not clean_ok:
        for name, verdict, body in rows:
            print("%-18s %s" % (name, verdict))
        print("\nPB537FLASH_MUTANTS FAIL - the clean row is red, no mutant is meaningful")
        return 1

    for name, rel, old, new, expect in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = hashlib.md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = hashlib.md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        if rc != 0 and expect in out and restored and before == after and not drift:
            verdict = "PASS(red: " + expect + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif expect not in out:
                reasons.append("red, but not on the card's arm")
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, out))

    if LOG:
        import pathlib
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s" % (row_name, body) for row_name, verdict, body in rows))
    for row_name, verdict, body in rows:
        print("%-18s %s" % (row_name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB537FLASH_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
