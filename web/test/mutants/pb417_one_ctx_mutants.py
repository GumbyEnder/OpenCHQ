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
  (c) pin-alone     web/test/nodes/pb283_sub_hide.mjs  -> ONE_CTX_OK rc 0. The node that reads
                    ctx.config now runs through the one-node runner on its own.

Mutants, one edit each, restored byte-for-byte:

  M-1 drop-config   `delete ctx.config;` after the factory call -> (a) red AND (c) red. This is the
                    honest consequence of the card's AC (d): the config field is exactly what (c)'s
                    node reads, so a config drop cannot red (a) alone while (c) is pb283_sub_hide.
  M-2 drop-skip     `delete ctx.skip;` after the factory call  -> (a) red only; (c) and (b) never
                    use ctx.skip. This is the single-field drop that reds (a) alone.

Usage:  python3 web/test/mutants/pb417_one_ctx_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after. No server is started by any row.
"""
import hashlib
import os
import pathlib
import subprocess
import sys


def parse(argv):
    wt = None
    log = os.environ.get("PB417_LOG", "")
    rest = []
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg.startswith("--worktree="):
            wt = pathlib.Path(arg.split("=", 1)[1]).resolve()
            i += 1
            continue
        if arg == "--worktree" and i + 1 < len(argv):
            wt = pathlib.Path(argv[i + 1]).resolve()
            i += 2
            continue
        if arg.startswith("--log="):
            log = arg.split("=", 1)[1]
            i += 1
            continue
        if arg == "--log" and i + 1 < len(argv):
            log = argv[i + 1]
            i += 2
            continue
        rest.append(arg)
        i += 1
    if wt is None:
        wt = pathlib.Path(rest[0] if rest else os.environ.get("PB417_WT", ".")).resolve()
    if not (wt / "web").is_dir():
        print("not a worktree: " + str(wt))
        sys.exit(64)
    return wt, log


WT, LOGPATH = parse(sys.argv[1:])
RUNNER = WT / "web" / "test" / "run-one-node.mjs"
CTX_LINE = 'const ctx = makeContext("", 0, { dataDir: path.join(tmpdir(), "openchq-one-node-" + process.pid) });'

# arm -> (node file, expected)
ARMS = {
    "a": ("_pb417_ctx_shape.mjs", "ok"),
    "b": ("_pb417_throws.mjs", "fail"),
    "c": ("pb283_sub_hide.mjs", "ok"),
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
