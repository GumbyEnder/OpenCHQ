#!/usr/bin/env python3
"""T-031 mutant battery - break the record and the board, one rule at a time.

The subject is web/test/nodes/t031_leaderboard.mjs, driven through web/test/probes/t031_one_node.mjs
against a server this battery starts from the worktree under test (the node reads /api/leaderboard
over HTTP, so it cannot run through run-one-node.mjs).

Rows (the declared red set is the arm letters the node's own FAIL lines name):

  clean                     the untouched tree: green, T031_NODE_OK
  M-1-no-rows-written       recordResults() stops inserting   -> (a) the write, and (b) because a
                            board with no rows cannot be checked for order
  M-2-sort-backwards        rankRows() sorts wins ascending   -> (b) only
  M-3-resign-is-a-loss      outcomeFor() stops naming the     -> (a) the resign outcome, and (b) the
                            resigning side 'resign'              per-era counter built from it

Usage:  python3 web/test/mutants/t031_leaderboard_mutants.py [--worktree <path>] [--log <path>]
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

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("T031_LOG", "")
rest = []
i = 0
while i < len(argv):
    if argv[i] == "--worktree" and i + 1 < len(argv):
        WT = pathlib.Path(argv[i + 1]).resolve()
        i += 2
        continue
    if argv[i] == "--log" and i + 1 < len(argv):
        LOG = argv[i + 1]
        i += 2
        continue
    rest.append(argv[i])
    i += 1
if WT is None:
    WT = pathlib.Path(rest[0] if rest else os.environ.get("T031_WT", ".")).resolve()
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "t031_leaderboard.mjs"
PROBE = "web/test/probes/t031_one_node.mjs"
RESULTS = "web/server/results.mjs"
LOBBY = "web/server/lobby.mjs"
LEG = "tests/e2e/t031-leaderboard-live.mjs"

MUTANTS = [
    (
        "M-1-no-rows-written", RESULTS,
        "  const rows = resultRowsFor(room, accountResolver(handle), now);\n",
        "  const rows = []; // MUTANT M-1: the writer writes nothing\n",
        ["(a)", "(b)"],
    ),
    (
        "M-2-sort-backwards", RESULTS,
        "    b.wins - a.wins ||\n",
        "    a.wins - b.wins || // MUTANT M-2: wins sort the wrong way\n",
        ["(b)"],
    ),
    (
        "M-3-resign-is-a-loss", RESULTS,
        "  if (reason && reason.kind === \"resignation\" && reason.side === side) return \"resign\";\n",
        "  // MUTANT M-3: the resigning side is no longer named\n",
        ["(a)", "(b)"],
    ),
]

# The wiring mutant: the node pin drives the module directly, so only the live leg can see that the
# lobby's close seam stopped calling the writer. Its declared red set is the arms that read a row.
LEG_MUTANTS = [
    (
        "M-4-close-seam-not-wired", LOBBY,
        "    if (room && room.match && room.match.over === true) recordResults(room);\n",
        "    // MUTANT M-4: the close seam no longer records the result\n",
        [
            "(a) the resigning seat's result row appears on the board with exactly one resign",
            "(b) the same account appears in the overall table",
            "(b) the signed-in caller's own row is resolved server-side",
            "(c) a fresh page reads the same row from the server",
            "(c) the lobby's Leaderboard panel lists the row and marks it as yours",
            "(c) the panel offers the era tabs and the W/L/Resigned header",
        ],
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
        self.data = tempfile.mkdtemp(prefix="t031-mut-data-")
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


def run_node(base):
    proc = subprocess.run(
        ["node", PROBE, str(ROOT_DIR), base, NODE_FILE], cwd=str(ROOT_DIR), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=120,
    )
    return proc.returncode, proc.stdout


def run_leg(out_dir):
    proc = subprocess.run(
        ["node", LEG, "--out=" + out_dir], cwd=str(ROOT_DIR), env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def failed_labels(out):
    """The leg's own `FAIL <label> :: <detail>` lines, label only."""
    labels = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            labels.append(line[5:].split(" :: ", 1)[0].strip())
    return labels


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failed_arms(out):
    """The node's own `FAIL <arm>: <detail>` lines, arm letter only."""
    arms = []
    for line in out.splitlines():
        if line.startswith("FAIL "):
            body = line[5:]
            arms.append(body.split(":", 1)[0].strip())
    return arms


def main():
    baseline = dirty_set()
    server = Server()
    if not server.start():
        server.stop()
        print("the worktree's server did not come up; nothing can be graded")
        return 64
    rows = []
    try:
        rc, out = run_node(server.base)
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
                rc, out = run_node(server.base)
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
                elif arms != want:
                    reasons.append("red set is " + (", ".join(arms) or "empty") + " not " + ", ".join(want))
                if not restored:
                    reasons.append("the file was not restored")
                if drift:
                    reasons.append("the worktree's dirty set moved")
                if "T031_NODE_OK" in out and rc == 0:
                    reasons.append("T031_NODE_OK on a mutant")
                verdict = "FAIL(" + "; ".join(reasons) + ")"
            rows.append((name + " -> node", verdict, rc, out))

        leg_dir = tempfile.mkdtemp(prefix="t031-leg-out-")
        rc, out = run_leg(leg_dir)
        clean_ok = rc == 0 and not failed_labels(out) and "T031_LB OK" in out
        rows.append((LEG + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))

        for name, rel, old_text, new_text, labels_wanted in LEG_MUTANTS:
            target = ROOT_DIR / rel
            original = target.read_bytes()
            text = original.decode("utf-8")
            if text.count(old_text) != 1:
                print("the mutant anchor was found %d times in %s - refusing to guess" % (text.count(old_text), rel))
                return 1
            target.write_bytes(text.replace(old_text, new_text).encode("utf-8"))
            try:
                rc, out = run_leg(tempfile.mkdtemp(prefix="t031-leg-mut-"))
            finally:
                target.write_bytes(original)
                restored = target.read_bytes() == original
                drift = dirty_set() != baseline
            labels = sorted(set(failed_labels(out)))
            want = sorted(set(labels_wanted))
            red_ok = rc != 0 and labels == want
            if red_ok and restored and not drift:
                verdict = "PASS(red " + str(len(want)) + " arms)"
            else:
                reasons = []
                if rc == 0:
                    reasons.append("green")
                elif not labels:
                    reasons.append("no FAIL line")
                elif labels != want:
                    reasons.append("red set is " + (", ".join(labels) or "empty") + " not " + ", ".join(want))
                if not restored:
                    reasons.append("the file was not restored")
                if drift:
                    reasons.append("the worktree's dirty set moved")
                verdict = "FAIL(" + "; ".join(reasons) + ")"
            rows.append((name + " -> leg", verdict, rc, out))
    finally:
        server.stop()

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-42s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nT031_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
