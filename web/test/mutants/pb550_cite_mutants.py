#!/usr/bin/env python3
"""PB-550 mutant battery - the paradrop loss pin must REJECT the old address, not just require the new one.

Two pins read the same config string:
  web/test/nodes/pb296b_paradrop.mjs  arm (o)
  web/test/nodes/pb542_paradrop_loss.mjs

Both pin structurally: the source must carry exactly one `decompiled.c:<n>` token and its digits must
be 8655. That is the half a positive-only pin lacks, and it is the half these rows grade.

Rows (each runs one node through web/test/run-one-node.mjs in the tree under test):
  clean                      untouched config/either pin            -> ONE_CTX_OK
  M-a-old-address            the source cites the old address        -> red, both pins
  M-b-both-addresses         the source cites 8655 AND the old one   -> red, both pins

M-b is the load-bearing row: it is the only arm that proves the token count, rather than the digits,
does the rejecting. A pin that only required /8655/ would pass M-b.

"red as required" means rc != 0, a ONE_CTX_FAIL line, and the pin's own structural phrase in the
output - a skip, a throw, or a stray crash does not count.

Usage:  python3 web/test/mutants/pb550_cite_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb550_cite_mutants", env_prefix="PB550")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

CONFIG = "config/game.json"
RUNNER = "web/test/run-one-node.mjs"
PINS = ["pb296b_paradrop.mjs", "pb542_paradrop_loss.mjs"]
GOOD = "decompiled.c:8655"
# The retired address is COMPUTED, never stored: the repo-wide search for it must return zero hits,
# and a mutant battery is the one place that still has to name the wrong answer to grade the pin.
RETIRED = "decompiled.c:%d" % (8655 - 9)
SPLIT = GOOD + " and " + RETIRED
PHRASE = "exactly one decompiled.c:<n> token"


def run_node(pin):
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), pin], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def patch_config(old, new):
    path = ROOT_DIR / CONFIG
    raw = path.read_bytes()
    before = raw.decode("utf-8")
    if before.count(old) != 1:
        raise RuntimeError("%s: expected exactly one %r, found %d" % (CONFIG, old, before.count(old)))
    path.write_bytes(before.replace(old, new, 1).encode("utf-8"))
    return hashlib.md5(raw).hexdigest()


def restore_config(raw_md5):
    path = ROOT_DIR / CONFIG
    subprocess.run(["git", "-C", str(ROOT_DIR), "checkout", "--", CONFIG], check=True,
                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    now = hashlib.md5(path.read_bytes()).hexdigest()
    if now != raw_md5:
        raise RuntimeError("%s did not restore: %s != %s" % (CONFIG, now, raw_md5))


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    print("worktree=%s" % ROOT_DIR)
    rows = []
    baseline = dirty_set()
    if baseline:
        print("FAIL pb550_cite_mutants :: tree is dirty before the battery: %s" % "; ".join(baseline))
        return 1
    start_md5 = hashlib.md5((ROOT_DIR / CONFIG).read_bytes()).hexdigest()

    try:
        for pin in PINS:
            rc, out = run_node(pin)
            ok = rc == 0 and "ONE_CTX_OK" in out
            rows.append(("clean-" + pin, ok, "rc=%d %s" % (rc, out.strip().splitlines()[-1] if out.strip() else "")))

        for label, new in [("M-a-old-address", RETIRED), ("M-b-both-addresses", SPLIT)]:
            raw_md5 = patch_config(GOOD, new)
            try:
                for pin in PINS:
                    rc, out = run_node(pin)
                    red = rc != 0 and "ONE_CTX_FAIL" in out and PHRASE in out
                    tail = [ln for ln in out.strip().splitlines() if "ONE_CTX_" in ln]
                    rows.append((label + "-" + pin, red, "rc=%d %s" % (rc, tail[-1] if tail else "")))
            finally:
                restore_config(raw_md5)
    except Exception as exc:  # noqa: BLE001 - a battery that cannot run says so in its own words
        print("FAIL pb550_cite_mutants :: %s: %s" % (type(exc).__name__, exc))
        return 1

    if hashlib.md5((ROOT_DIR / CONFIG).read_bytes()).hexdigest() != start_md5:
        print("FAIL pb550_cite_mutants :: %s left modified after the battery" % CONFIG)
        return 1

    failed = [r for r in rows if not r[1]]
    for name, ok, detail in rows:
        print("%s %s :: %s" % ("PASS" if ok else "FAIL", name, detail))
    if failed:
        print("FAIL pb550_cite_mutants :: %d/%d rows" % (len(failed), len(rows)))
        return 1
    print("PB550_CITE_MUTANTS OK %d/%d" % (len(rows), len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
