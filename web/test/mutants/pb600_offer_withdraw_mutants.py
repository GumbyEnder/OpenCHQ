#!/usr/bin/env python3
"""PB-600 mutant battery - each mutant must go red on the arm it breaks, and only that arm.

The subject is web/test/nodes/pb600_offer_withdraw.mjs, driven through web/test/run-one-node.mjs in
the worktree under test. No HTTP: the node builds the lobby in-process on a throwaway data dir.

  clean                    the untouched tree: green, ONE_CTX_OK
  M-1-no-withdrawal        a re-offer leaves the earlier row standing and silent       -> (b)
  M-2-row-kept             the frame is sent but the row stays answerable in the store -> (c)
  M-3-handover-pair-rule   the handover keeps the OLD pair/room rule (silent delete)   -> (e)

"red as required" means rc != 0 AND the ONE_CTX_FAIL line carries that arm's own letter.

Usage:  python3 web/test/mutants/pb600_offer_withdraw_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
"""
import os
import pathlib
import re
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb600_offer_withdraw_mutants", env_prefix="PB600")
ROOT_DIR = WT

NODE_FILE = "pb600_offer_withdraw.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"

MUTANTS = [
    (
        "M-1-no-withdrawal", LOBBY,
        "    withdrawOffers(from, id);",
        "    /* MUTANT M-1: the earlier row is left standing and silent */",
        ["b"],
    ),
    (
        "M-2-row-kept", LOBBY,
        "      invites.delete(id);\n      const peer = sockets.get(old.to);",
        "      /* MUTANT M-2: the row stays in the store, so a stale Accept still answers */\n"
        "      const peer = sockets.get(old.to);",
        ["c"],
    ),
    (
        "M-3-handover-pair-rule", LOBBY,
        "    withdrawOffers(username, id);",
        "    // MUTANT M-3: the old pair/room rule, which deletes without telling anyone\n"
        "    for (const [oldId, old] of invites) {\n"
        "      if (old.handover && old.handover.roomId === room.id) invites.delete(oldId);\n"
        "      else if (!old.handover && old.from === username && old.to === to) invites.delete(oldId);\n"
        "    }",
        ["e"],
    ),
]


def subprocess_run():
    return subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )


def failed_arms(out):
    hit = re.search(r"ONE_CTX_FAIL\s+\S+:\s+pb600: \(([a-z])\)", out)
    return [hit.group(1)] if hit else []


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    if not (ROOT_DIR / "web").is_dir():
        print("not a worktree: " + str(ROOT_DIR))
        return 64
    baseline = dirty_set()
    rows = []
    logs = []

    proc = subprocess_run()
    clean_ok = proc.returncode == 0 and "ONE_CTX_OK" in proc.stdout
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(proc.returncode) + ")", proc.returncode))
    logs.append("===== clean (rc=%d)\n%s" % (proc.returncode, proc.stdout))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old), rel))
            return 1
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            proc = subprocess_run()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        got = failed_arms(proc.stdout)
        ok = proc.returncode != 0 and got == arms_wanted and restored and not drift
        rows.append((name, ("RED-AS-REQUIRED (" + ",".join(got) + ")") if ok else
                     "WRONG (rc=%d arms=%s restored=%s drift=%s)" % (proc.returncode, ",".join(got), restored, drift),
                     proc.returncode))
        logs.append("===== %s (rc=%d)\n%s" % (name, proc.returncode, proc.stdout))

    print("")
    width = max(len(r[0]) for r in rows) + 2
    for name, verdict, rc in rows:
        print(name.ljust(width) + verdict)
    if LOG:
        pathlib.Path(LOG).expanduser().write_text("\n".join(logs))
        print("log: " + LOG)
    bad = [r for r in rows if not r[1].startswith(("PASS", "RED-AS-REQUIRED"))]
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
