#!/usr/bin/env python3
"""PB-421 mutant battery - break the opponent split, one rule at a time.

The subject is web/test/nodes/pb421_opponent_split.mjs, driven through
web/test/probes/t031_one_node.mjs against a server this battery starts from the worktree under test
(the pin reads /api/leaderboard over HTTP, so it cannot run through run-one-node.mjs).

Rows (the declared red set is the arm letters the pin's own FAIL lines name):

  clean                          the untouched tree: green, T031_NODE_OK
  M-1-filter-ignored             opponentFilter() ignores every selector
                                 -> (a) both sides become the whole board, (b) the 1942/human table
                                    stops being empty, (c) a member's 0 becomes its other-side
                                    record, and (e) every level reads as the whole computer side
  M-2-computer-includes-human    the computer bucket matches every row
                                 -> (a) the human war appears on both sides, (b) the 1986 computer
                                    table gains Bob, and (c) a human-only member stops reading 0
                                    on the computer side
  M-3-level-not-the-key          `bot:N` collapses to the whole bot side
                                 -> (e) level 2 and level 4 read as one bucket (and only (e): the
                                    level-4 war is in 1986, so the 1942 arms do not move)
  M-4-own-row-from-the-board     the own row is only looked up in the ranked list
                                 -> (c) a member with 0 on the side it asked about vanishes instead
                                    of reading 0/0/0
  M-5-row-leaks-opponent         publicRow() adds the opponent to every row
                                 -> (d) the six-key whitelist is broken

Usage:  python3 web/test/mutants/pb421_opponent_split_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte. The server this
battery starts uses its own throwaway OPENCHQ_WEB_DATA and is killed on the way out.
"""
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from _harness import battery

WT, LOG = battery("pb421_opponent_split_mutants", env_prefix="PB421")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb421_opponent_split.mjs"
PROBE = "web/test/probes/t031_one_node.mjs"
RESULTS = "web/server/results.mjs"

MUTANTS = [
    (
        "M-1-filter-ignored", RESULTS,
        '  if (!key || key === "all") return null;\n',
        '  return null; // MUTANT M-1: the split ignores every selector\n',
        ["(a)", "(b)", "(c)", "(e)"],
    ),
    (
        "M-2-computer-includes-human", RESULTS,
        '  if (key === "computer" || key === "bot") return { key: "computer", sql: "opponent LIKE \'bot%\'", args: [] };\n',
        '  if (key === "computer" || key === "bot") return { key: "computer", sql: "opponent LIKE \'%\'", args: [] }; // MUTANT M-2\n',
        ["(a)", "(b)", "(c)"],
    ),
    (
        "M-3-level-not-the-key", RESULTS,
        '  if (/^bot:[1-9][0-9]*$/.test(key)) return { key, sql: "opponent = ?", args: [key] };\n',
        '  if (/^bot:[1-9][0-9]*$/.test(key)) return { key, sql: "opponent LIKE \'bot%\'", args: [] }; // MUTANT M-3\n',
        ["(e)"],
    ),
    (
        "M-4-own-row-from-the-board", RESULTS,
        "  const own = you ? ownRecord(handle, you, wantsOpponent) : null;\n",
        "  const own = null; // MUTANT M-4: the own row is only ever read off the ranked list\n",
        ["(c)"],
    ),
    (
        "M-5-row-leaks-opponent", RESULTS,
        "function publicRow({ rank, username, wins, losses, resigns, played }) {\n"
        "  return { rank, username, wins, losses, resigns, played };\n",
        "function publicRow({ rank, username, wins, losses, resigns, played, opponent }) {\n"
        "  return { rank, username, wins, losses, resigns, played, opponent }; // MUTANT M-5\n",
        ["(d)"],
    ),
]


def free_port():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    return port


class Server:
    def __init__(self):
        self.port = free_port()
        self.data = tempfile.mkdtemp(prefix="pb421-mut-data-")
        self.proc = None

    def start(self):
        env = dict(os.environ)
        env.update({
            "OPENCHQ_WEB_DATA": self.data,
            "OPENCHQ_WEB_PORT": str(self.port),
            "OPENCHQ_WEB_HOST": "127.0.0.1",
        })
        self.proc = subprocess.Popen(
            ["node", "web/server/main.mjs"], cwd=str(ROOT_DIR), env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        deadline = time.time() + 30
        while time.time() < deadline:
            try:
                with urllib.request.urlopen("http://127.0.0.1:%d/api/version" % self.port, timeout=1) as res:
                    if res.status == 200:
                        return True
            except Exception:
                time.sleep(0.25)
        return False

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.proc.kill()

    @property
    def base(self):
        return "http://127.0.0.1:%d" % self.port


def run_node():
    """A fresh server (and store) per row, so each row grades the code that row mutated."""
    server = Server()
    try:
        if not server.start():
            return 64, "the worktree's server did not come up\n"
        env = dict(os.environ)
        env["OPENCHQ_SUITE_DATA"] = server.data
        proc = subprocess.run(
            ["node", PROBE, str(ROOT_DIR), server.base, NODE_FILE], cwd=str(ROOT_DIR), env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180,
        )
        return proc.returncode, proc.stdout
    finally:
        server.stop()


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The pin's own `FAIL <arm>: <detail>` lines, arm letter only."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            body = line[5:]
            arms.append(body.split(":", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and not failed_arms(out) and "T031_NODE_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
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
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        red_ok = rc != 0 and arms == want
        if red_ok and restored and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not arms:
                reasons.append("no FAIL line")
            else:
                missing = sorted(set(want) - set(arms))
                extra = sorted(set(arms) - set(want))
                if missing:
                    reasons.append("no FAIL line for: " + ", ".join(missing))
                if extra:
                    reasons.append("also red: " + ", ".join(extra))
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    ok = all(row[1].startswith("PASS") for row in rows)
    lines = ["PB421_MUTANTS " + ("OK" if ok else "FAIL")]
    for name, verdict, rc, out in rows:
        lines.append("  %-32s %s (rc=%d)" % (name, verdict, rc))
        if not verdict.startswith("PASS"):
            for line in out.splitlines():
                if line.startswith("FAIL "):
                    lines.append("      " + line[:200])
        print(lines[-1])
    text = "\n".join(lines) + "\n"
    if LOG:
        pathlib.Path(LOG).write_text(text, encoding="utf-8")
    print(text, end="")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
