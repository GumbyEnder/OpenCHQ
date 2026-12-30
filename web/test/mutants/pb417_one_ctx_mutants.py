#!/usr/bin/env python3
"""PB-417 mutant battery - break the one-node ctx one field at a time, and the arms must red exactly there.

PB-417's subject is the bare ctx: `node web/test/run-one-node.mjs <root> pb283_sub_hide.mjs` used to
hand the node `{fail}` only, so a pin that reads ctx.config died on
"Cannot read properties of undefined (reading 'sightCells')" and a runner that counts skips could
still call that ok. The runner now asks run.mjs for its own makeContext.

Arms, each graded from a real invocation of the runner, not from reading its source:

  (a) ctx-shape     web/test/nodes/_pb417_ctx_shape.mjs -> ONE_CTX_OK rc 0. The fixture asserts
                    config == config/game.json, and that fail/skip/waitFor/waitUntil/sqlite/
                    register/socket are functions, and that ctx.skip throws a skip-shaped error.
  (b) throw-is-FAIL web/test/nodes/_pb417_throws.mjs   -> ONE_CTX_FAIL rc 1, no ONE_CTX_OK. It
                    throws before it touches the ctx: that must never read ok, and never skip.
  (c) pin-alone     web/test/nodes/pb593_sub_visibility.mjs -> ONE_CTX_OK rc 0. A real pin that
                    reads its radii from ctx.config (PB-1008) runs through the one-node runner on
                    its own, and a config drop reddens it with its own assertion. PB-417's original
                    arm (c) was pb283_sub_hide, which read ctx.config.sightCells; PB-762 moved
                    pb283's radius to rules.sightRadius2, so pb283 stopped reading ctx.config and
                    could no longer grade the config-drop consequence. pb593 is the surviving
                    config-driven radius pin, so arm (c) is re-pointed there (PB-1069).

Mutants, one edit each, restored byte-for-byte:

  M-1 drop-config   `delete ctx.config;` after the factory call -> (a) red AND (c) red. This is the
                    honest consequence of the card's AC (d): the config field is exactly what (c)'s
                    node reads, so a config drop cannot red (a) alone.
  M-2 drop-skip     `delete ctx.skip;` after the factory call  -> (a) red only; (c) and (b) never
                    use ctx.skip. This is the single-field drop that reds (a) alone.

PB-1069 reshape (base 54a74d0): the CTX_LINE anchor was re-keyed from the pre-PB-908 inline
path.join shape to the current webDataDir shape (run-one-node.mjs:80), clearing the rc=64
stale-shape refusal; arm (c) was re-pointed from pb283_sub_hide to pb593_sub_visibility because
PB-762 moved pb283's radius off ctx.config. The mutation bodies (the delete statements) and the
declared red sets are unchanged.

Usage:  python3 web/test/mutants/pb417_one_ctx_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after. No server is started by any row.
"""
import hashlib
import os
import pathlib
import subprocess
import sys

from _harness import battery


def parse(argv):
    wt, log = battery("pb417_one_ctx_mutants", argv=argv, env_prefix="PB417")
    return wt, log


WT, LOGPATH = parse(sys.argv[1:])
RUNNER = WT / "web" / "test" / "run-one-node.mjs"
CTX_LINE = 'const ctx = makeContext("", 0, { dataDir: webDataDir });'

# arm -> (node file, expected)
ARMS = {
    "a": ("_pb417_ctx_shape.mjs", "ok"),
    "b": ("_pb417_throws.mjs", "fail"),
    "c": ("pb593_sub_visibility.mjs", "ok"),
}

MUTANTS = [
    ("M-1", "ctx-without-config", CTX_LINE + "\ndelete ctx.config;", {"a", "c"}),
    ("M-2", "ctx-without-skip", CTX_LINE + "\ndelete ctx.skip;", {"a"}),
]

LOG = []


def say(line=""):
    print(line)
    LOG.append(line)


def md5(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def run_arm(arm):
    node, expect = ARMS[arm]
    proc = subprocess.run(
        ["node", "web/test/run-one-node.mjs", str(WT), node],
        cwd=str(WT),
        capture_output=True,
        text=True,
        env=dict(os.environ, NODE_NO_WARNINGS="1"),
    )
    out = proc.stdout + proc.stderr
    if expect == "ok":
        return proc.returncode == 0 and ("ONE_CTX_OK " + node) in out
    return (
        proc.returncode == 1
        and ("ONE_CTX_FAIL " + node) in out
        and "ONE_CTX_OK" not in out
    )


def measure(tag):
    red = set()
    for arm in sorted(ARMS):
        ok = run_arm(arm)
        say("  arm (%s) %-22s %s" % (arm, ARMS[arm][0], "green" if ok else "RED"))
        if not ok:
            red.add(arm)
    say("  red = %s" % (sorted(red) or "[]"))
    return red


def main():
    dirty = subprocess.run(
        ["git", "status", "--porcelain"], cwd=str(WT), capture_output=True, text=True
    ).stdout.strip()
    if dirty:
        say("worktree is not clean; refusing to mutate it:")
        say(dirty)
        return 64

    original = RUNNER.read_bytes()
    original_md5 = md5(RUNNER)
    if CTX_LINE.encode() not in original:
        say("the ctx line the mutants edit is gone; refusing to grade a shape it did not find")
        return 64
    say("runner md5 %s" % original_md5)

    say("clean tree")
    clean_red = measure("clean")
    if clean_red:
        say("PB417_MUTANTS FAILED - the clean tree reds %s" % sorted(clean_red))
        return 1
    if md5(RUNNER) != original_md5:
        say("runner changed during the clean row")
        return 1

    rows_ok = 1
    failed = False
    for mid, label, patch, declared in MUTANTS:
        mutated = original.replace(CTX_LINE.encode(), patch.encode(), 1)
        if mutated == original:
            say("%s %s: patch did not apply" % (mid, label))
            failed = True
            break
        RUNNER.write_bytes(mutated)
        say("")
        say("%s %s" % (mid, label))
        try:
            red = measure(mid)
        finally:
            RUNNER.write_bytes(original)
        if md5(RUNNER) != original_md5:
            say("%s: restore is not byte-for-byte" % mid)
            failed = True
            break
        if red != declared:
            say("%s: declared %s, measured %s" % (mid, sorted(declared), sorted(red)))
            failed = True
        else:
            say("%s: red exactly %s" % (mid, sorted(declared)))
            rows_ok += 1

    after = subprocess.run(
        ["git", "status", "--porcelain"], cwd=str(WT), capture_output=True, text=True
    ).stdout.strip()
    say("")
    say("dirty_after=%d" % len(after.splitlines()))
    if after:
        say(after)
    if LOGPATH:
        pathlib.Path(LOGPATH).write_text("\n".join(LOG) + "\n")
        say("log written to " + LOGPATH)
    if failed or after:
        say("PB417_MUTANTS FAILED")
        return 1
    say("PB417_MUTANTS OK - %d/%d rows as required" % (rows_ok, len(MUTANTS) + 1))
    return 0


if __name__ == "__main__":
    sys.exit(main())
