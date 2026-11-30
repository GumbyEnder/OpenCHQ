#!/usr/bin/env python3
"""PB-402 mutant battery - break the captured-airstrip destroy, and the pin that owns it must notice.

PB-402 asks for the mutant the card never had. The rule is already in the product:

  web/server/economy.mjs   capture of an air strip destroys the enemy aircraft based on its own
                           cell, in the same pass, with cause "capture" (Manual printed p.10)
  web/server/log.mjs       the seat that lost the aircraft reads "lost an aircraft at <site>;
                           the air strip was captured"
  web/test/nodes/t021_layers.mjs   A: the aircraft based on the captured city is destroyed

The node pin proves the rule; tests/e2e/pb402-airstrip-capture.mjs proves the same rule from a
player's seat on a real page against a real socket (red bases an aircraft on Bonn, blue marches an
infantry in and takes it). This battery proves the pin has teeth:

  M-1  skip-the-destroy   the air-strip branch never runs                      -> node pin red on
                          "the aircraft based on the captured city is destroyed"
  M-2  sweep-the-cell     the air-layer guard inside the removal loop is gone    -> node pin red on
                          "the capture destroys the air-layer guard"

"red as required" means rc != 0 AND the output carries the arm's own sentence. The clean tree is
graded first, so a red that was already there cannot be credited to a mutant.

Usage:  python3 web/test/mutants/pb402_airstrip_capture_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every mutant is restored byte-for-byte.
OPENCHQ_DATA (the extracted board) is inherited.
"""
import json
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
LOG = os.environ.get("PB402_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB402_WT", ".")).resolve()

NODE = "t021_layers.mjs"

MUTANTS = [
    (
        "M-1-skip-the-destroy", "web/server/economy.mjs",
        "      if (cells && cells[i] !== null && AIRSTRIP_KINDS.has(kind)) {",
        "      if (false) {  // MUTANT M-1: a captured air strip spares the plane based on it",
        "the aircraft based on the captured city is destroyed",
    ),
    (
        "M-2-sweep-the-cell", "web/server/economy.mjs",
        "          if (layerOf(piece) !== \"air\") continue;",
        "          // MUTANT M-2: the air-layer guard is gone; the removal sweeps the cell",
        "the capture destroys the aircraft and leaves the non-air piece alone",
    ),
]

RUNNER = """import path from "node:path";
import { pathToFileURL } from "node:url";
const root = process.cwd();
const file = process.argv[2];
const mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
await mod.run({
  base: process.env.PB_BASE,
  dataDir: process.env.PB_DATA,
  fail: (message) => { throw new Error(message); },
});
console.log("ONE_CTX_OK " + file);
"""


def free_port():
    probe = socket.socket()
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


def run_node():
    """Start the product's own server on a throwaway data dir, run the one node against it."""
    port = free_port()
    data = tempfile.mkdtemp(prefix="pb402-mut-")
    runner = WT / ".pb402-run-node.mjs"
    runner.write_text(RUNNER, encoding="utf-8")
    env = dict(os.environ)
    env.update({"OPENCHQ_WEB_HOST": "127.0.0.1", "OPENCHQ_WEB_PORT": str(port),
                "OPENCHQ_WEB_DATA": data, "PB_BASE": "http://127.0.0.1:" + str(port), "PB_DATA": data})
    server = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(WT), env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        base = "http://127.0.0.1:" + str(port)
        up = False
        for _ in range(200):
            try:
                with urllib.request.urlopen(base + "/api/health", timeout=1) as res:
                    if res.status == 200:
                        up = True
                        break
            except Exception:
                time.sleep(0.1)
        if not up:
            return 63, "server never answered on " + base
        proc = subprocess.run(["node", str(runner), NODE], cwd=str(WT), env=env,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
        return proc.returncode, proc.stdout
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except Exception:
            server.kill()
        runner.unlink(missing_ok=True)


def main():
    rows = []
    logs = []

    rc, out = run_node()
    rows.append((NODE + "-clean", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, ""))
    if rc != 0:
        print("the clean tree is already red for %s - the mutant proves nothing" % NODE)
    logs.append("===== " + NODE + " clean (rc=" + str(rc) + ")\n" + out)

    for name, rel, old, new, arm in MUTANTS:
        target = WT / rel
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
        found = arm in out
        verdict = "PASS(red %s)" % arm if (rc != 0 and found) else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the arm: " + arm)
        rows.append((name + " -> node", verdict, rc, ""))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, _ in rows:
        print(("%-" + str(width) + "s  %-40s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB402_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
