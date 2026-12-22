#!/usr/bin/env python3
"""PB-422 mutant battery - break the test-account marker, one rule at a time.

The subject is web/test/nodes/pb422_test_accounts.mjs, driven through
web/test/probes/t031_one_node.mjs against a server this battery starts from the worktree under test
(the pin reads the registration route and the database that server holds, so it cannot run through
run-one-node.mjs).

Rows (the declared red set is the arm letters the pin's own FAIL lines name):

  clean                        the untouched tree: green
  M-1-marker-never-written     register() writes is_test=0 for every account
                               -> (a) the marker, (b) the tables, (c) the unranked own row, and
                                  (d) the count after the data step (the store never had a flagged
                                  row to hide, so the cascade is the honest reading)
  M-2-rank-filter-dropped      the board's SQL stops filtering on the marker
                               -> (b) every tab and the count, (c) the own row, (d) the data step
  M-3-own-row-from-the-board   `you` is looked up in the ranked list again
                               -> (c) the unranked own row, (d) the flagged caller's own history
  M-4-filter-is-a-name-pattern the filter looks at the handle, not the column
                               -> (b) the tables, (c) the own row, (d) the data step
  M-5-body-sets-the-marker     a register body can flag itself
                               -> (a) the route, on the row it writes

Usage:  python3 web/test/mutants/pb422_test_account_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte. The server this
battery starts uses its own throwaway OPENCHQ_WEB_DATA and is killed on the way out.
"""
import os
import pathlib
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from _harness import battery

WT, LOG = battery("pb422_test_account_mutants", env_prefix="PB422")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb422_test_accounts.mjs"
PROBE = "web/test/probes/t031_one_node.mjs"
DB = "web/server/db.mjs"
RESULTS = "web/server/results.mjs"
MAIN = "web/server/main.mjs"

# The pin and the server must hold the same fixture token; the module is the one source of truth.
_token_match = re.search(r'LOCAL_TEST_TOKEN\s*=\s*"([^"]+)"',
                         (ROOT_DIR / "web/test/localtoken.mjs").read_text(encoding="utf-8"))
if not _token_match:
    print("web/test/localtoken.mjs no longer names LOCAL_TEST_TOKEN; nothing can be graded")
    sys.exit(1)
TOKEN = _token_match.group(1)

MUTANTS = [
    (
        "M-1-marker-never-written", DB,
        "created, options.test === true ? 1 : 0);",
        "created, 0); // MUTANT M-1: the marker is never written",
        ["(a)", "(b)", "(c)", "(d)"],
    ),
    (
        "M-2-rank-filter-dropped", RESULTS,
        '  const where = ["COALESCE(u.is_test, 0) = 0"];',
        '  const where = ["1 = 1"]; // MUTANT M-2: the board stops reading the marker',
        ["(b)", "(c)", "(d)"],
    ),
    (
        "M-3-own-row-from-the-board", RESULTS,
        '  const own = you ? ownRecord(handle, you, wantsOpponent) : null;',
        '  const own = null; // MUTANT M-3: `you` is looked up in the ranked list again',
        ["(c)", "(d)"],
    ),
    (
        "M-4-filter-is-a-name-pattern", RESULTS,
        '  const where = ["COALESCE(u.is_test, 0) = 0"];',
        '  const where = ["r.username NOT LIKE \'lb%\'"]; // MUTANT M-4: the filter is a name pattern',
        ["(b)", "(c)", "(d)"],
    ),
    (
        "M-5-body-sets-the-marker", MAIN,
        "      test = verdict.test;",
        "      test = Boolean(body.test || body.is_test || verdict.test); // MUTANT M-5: the body flags itself",
        ["(a)"],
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
        self.data = tempfile.mkdtemp(prefix="pb422-mut-data-")
        self.proc = None

    def start(self):
        env = dict(os.environ)
        env.update({
            "OPENCHQ_WEB_DATA": self.data,
            "OPENCHQ_WEB_PORT": str(self.port),
            "OPENCHQ_WEB_HOST": "127.0.0.1",
            "OPENCHQ_TEST_TOKEN": TOKEN,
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
    """A FRESH server (and a fresh throwaway store) per row.

    Reusing one server was a false-red machine: the pin registers HttpTest/HttpPlain/HttpWrong by name,
    so the second row got "That name is taken", and the third row read the previous row's flagged rows.
    One server per row also means each row grades the code that row mutated.
    """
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
    clean_ok = rc == 0 and not failed_arms(out)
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
    lines = ["PB422_MUTANTS " + ("OK" if ok else "FAIL")]
    for name, verdict, rc, out in rows:
        lines.append("  %-32s %s (rc=%d)" % (name, verdict, rc))
        # A red set that is not the declared one is only fixable if the row's own sentences are visible.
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