#!/usr/bin/env python3
"""PB-931 mutant battery - break the unauthenticated password-change door, one rule at a time.

The subject is web/test/nodes/pb931_accounts_anon_password_guard.mjs, driven through
web/test/probes/t031_one_node.mjs against a server this battery starts from the worktree under test
(the pin reads the /api/password refusal over HTTP, so it cannot run through run-one-node.mjs, which
deliberately has no server behind it).

Verify-first (PB-931 AC1, base 8a0dd7e): the door's refusal - `send(res, 401, { error: "Sign in
first." })` in the /api/password branch - is asserted by no existing node guard and mutated by no
existing battery. account_ops always presents a session; pb314's page leg grades the disclosure's
geometry, not the wire 401; pb917/pb422/pb895 mutate other anchors in db.mjs/results.mjs/main.mjs.
Every anchor below is a line no other battery touches.

Rows (the declared red set is the arm letters the pin's own FAIL lines name):

  clean                        the untouched tree: green, no FAIL line
  M-1-refusal-status-400       the door answers 400 instead of 401
                               -> (a) the anonymous caller, (b) the dead token, (c) the never-issued
                                  token each read a non-401 status
  M-2-refusal-status-200       the door answers 200 { ok: true } instead of refusing
                               -> (a), (b), (c) each read a non-401 status (and no refusal sentence)
  M-3-refusal-sentence         the door keeps 401 but says the wrong sentence
                               -> (a), (b), (c) each read a refusal that is not "Sign in first."

Usage:  python3 web/test/mutants/pb931_accounts_anon_password_mutants.py [--worktree <path>] [--log <path>]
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

from _harness import battery, refuse_self_mutation

WT, LOG = battery("pb931_accounts_anon_password_mutants", env_prefix="PB931")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb931_accounts_anon_password_guard.mjs"
PROBE = "web/test/probes/t031_one_node.mjs"
MAIN = "web/server/main.mjs"

# The one line the pin grades. It occurs exactly once in main.mjs (verified at base 8a0dd7e).
DOOR_OLD = '      send(res, 401, { error: "Sign in first." });'
DOOR_M1 = '      send(res, 400, { error: "Sign in first." }); // MUTANT M-1: the refusal is the wrong status'
DOOR_M2 = '      send(res, 200, { ok: true }); // MUTANT M-2: the door lets the anonymous caller through'
DOOR_M3 = '      send(res, 401, { error: "Go away, private." }); // MUTANT M-3: the refusal says the wrong thing'

# (name, product file, old anchor, new text, expected red arm letters)
MUTANTS = [
    ("M-1-refusal-status-400", MAIN, DOOR_OLD, DOOR_M1, ["(a)", "(b)", "(c)"]),
    ("M-2-refusal-status-200", MAIN, DOOR_OLD, DOOR_M2, ["(a)", "(b)", "(c)"]),
    ("M-3-refusal-sentence", MAIN, DOOR_OLD, DOOR_M3, ["(a)", "(b)", "(c)"]),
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
        self.data = tempfile.mkdtemp(prefix="pb931-mut-data-")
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
        subprocess.run(["rm", "-rf", self.data], check=False)

    @property
    def base(self):
        return "http://127.0.0.1:%d" % self.port


def run_node():
    """A FRESH server (and a fresh throwaway store) per row.

    Reusing one server would let one row's victim leak into the next; one server per row also means
    each row grades the code that row mutated.
    """
    server = Server()
    try:
        if not server.start():
            return 64, "the worktree's server did not come up\n"
        proc = subprocess.run(
            ["node", PROBE, str(ROOT_DIR), server.base, NODE_FILE], cwd=str(ROOT_DIR),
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
    # PB-803: no row may edit the node it grades. Rows carry the PRODUCT file in row[1].
    refuse_self_mutation("pb931_accounts_anon_password_mutants", [NODE_FILE], MUTANTS)

    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and not failed_arms(out)
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=%s)" % rc, rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, arms_wanted in MUTANTS:
        target = ROOT_DIR / rel
        original = target.read_bytes()
        before = __import__("hashlib").md5(original).hexdigest()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(the anchor occurs %d times)" % text.count(old), None, ""))
            continue
        target.write_bytes(text.replace(old, new).encode("utf-8"))
        mutated_md5 = __import__("hashlib").md5(target.read_bytes()).hexdigest()
        try:
            rc, out = run_node()
        finally:
            target.write_bytes(original)
            restored = target.read_bytes() == original
            after = __import__("hashlib").md5(target.read_bytes()).hexdigest()
            drift = dirty_set() != baseline
        arms = sorted(set(failed_arms(out)))
        want = sorted(set(arms_wanted))
        red_ok = rc != 0 and arms == want
        verdict_line = "%s md5 before=%s mutated=%s after=%s rc=%s" % (rel, before, mutated_md5, after, rc)
        if red_ok and restored and before == after and not drift:
            verdict = "PASS(red " + " + ".join(arms_wanted) + ") | " + verdict_line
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
            if not restored or before != after:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the tree was dirty before or after")
            verdict = "FAIL(" + "; ".join(reasons) + ") | " + verdict_line
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).parent.mkdir(parents=True, exist_ok=True)
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s\n%s\n%s" % (row_name, verdict, body) for row_name, verdict, rc, body in rows),
            encoding="utf-8")

    ok = all(row[1].startswith("PASS") for row in rows)
    lines = ["PB931_MUTANTS " + ("OK" if ok else "FAIL")]
    for row_name, verdict, rc, out in rows:
        lines.append("  %-30s %s" % (row_name, verdict))
        if not verdict.startswith("PASS"):
            for line in out.splitlines():
                if line.startswith("FAIL "):
                    lines.append("      " + line[:200])
    text = "\n".join(lines) + "\n"
    print(text, end="")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
