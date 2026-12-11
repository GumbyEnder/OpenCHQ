#!/usr/bin/env python3
"""PB-746 mutant battery - peace must close the memory's paint gate.

`web/test/nodes/pb734_sight_memory.mjs` arm (i) grades the WIRE during a peace window: a contact
remembered before the cease fire must leave the seat's map, the seat's own pieces must stay, and a
live sighting must not seed a new row while peace holds. The paint gate is view.mjs's
`seenReason`, which answers "sight" for a remembered row only `if (!peace && !hidden && ...)`.

  clean   the unmutated tree must run the node to ONE_CTX_OK.
  M-1     drop `!peace` from that gate. The remembered contact is painted during the cease fire and
          arm (i) must go RED in its own words ("PEACE: blue's wire still draws the remembered
          contact"). rc != 0 alone would pass if the node died somewhere else, so the arm's name is
          the verdict.

The node runs in-process (no server), so the battery is a `run-one-node` invocation per arm. The
file is restored from its original bytes and the blob id compared after the mutant.

Usage: python3 web/test/mutants/pb746_peace_memory_mutants.py [--worktree PATH] [--log PATH]
"""
import os
import pathlib
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _harness import battery  # noqa: E402

NAME = "pb746_peace_memory_mutants"
WT, LOG = battery(NAME, env_prefix="PB746")
NODE = "pb734_sight_memory.mjs"
RUNNER = "web/test/run-one-node.mjs"
VIEW = "web/server/view.mjs"
ARM = "pb746: (i) PEACE"
OLD = '  if (!peace && !hidden && rememberedAt(match, side, unit)) return "sight";'
NEW = '  if (!hidden && rememberedAt(match, side, unit)) return "sight";  // MUTANT M-1: peace dropped'


def say(msg):
    line = str(msg)
    print(line, flush=True)
    if LOG:
        with pathlib.Path(LOG).open("a", encoding="utf-8") as fh:
            fh.write(line + "\n")


def env():
    out = dict(os.environ)
    data = "/mnt/nas/projects/Command HQ/modern/extracted"
    if os.path.isdir(data) and not out.get("OPENCHQ_DATA"):
        out["OPENCHQ_DATA"] = data
    return out


def run_node(tag):
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=env(),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300)
    text = proc.stdout or ""
    verdict = [ln.strip() for ln in text.splitlines() if ln.startswith("ONE_CTX_")]
    say("%s: node rc=%s verdict=%r" % (tag, proc.returncode, verdict[-1] if verdict else None))
    return proc.returncode, text, (verdict[-1] if verdict else "")


def blob(path):
    return subprocess.run(["git", "-C", str(WT), "hash-object", str(path)],
                          stdout=subprocess.PIPE, text=True).stdout.strip()


def main():
    say("%s start worktree=%s" % (NAME, WT))

    rc, text, verdict = run_node("clean")
    if rc != 0 or not verdict.startswith("ONE_CTX_OK"):
        say("FAIL %s :: the CLEAN tree does not pass the sight-memory node: %r" % (NAME, verdict))
        return 1

    path = WT / VIEW
    original = path.read_bytes()
    good = blob(path)
    if OLD.encode() not in original:
        say("FAIL %s :: the mutation anchor line is not in %s - this battery is stale" % (NAME, VIEW))
        return 1
    try:
        path.write_bytes(original.replace(OLD.encode(), NEW.encode(), 1))
        rc_mut, text_mut, verdict_mut = run_node("M-1-peace-paints-memory")
        named = rc_mut != 0 and ARM in text_mut
        say("M-1 named-arm=%s" % named)
        if not named:
            say("FAIL %s :: M-1 did not red arm (i) by name: %r" % (NAME, verdict_mut))
            return 1
        line = [ln.strip() for ln in text_mut.splitlines() if ARM in ln]
        say("M-1 arm line: %r" % (line[-1] if line else None))
    finally:
        path.write_bytes(original)
        back = blob(path)
        say("restore %s blob %s -> %s %s" % (VIEW, good[:12], back[:12], "SAME" if back == good else "DIFFERENT"))

    say("PB746_PEACE_MEMORY_MUTANTS OK - clean ONE_CTX_OK; dropping !peace reds arm (i) by name")
    return 0


if __name__ == "__main__":
    sys.exit(main())
