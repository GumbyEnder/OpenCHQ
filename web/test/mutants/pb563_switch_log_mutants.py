#!/usr/bin/env python3
"""PB-563 mutant battery - take away one property of the switch line, and pb563 must red.

PM 13102 accepted the card with four ACs; three of them are pinned by
web/test/nodes/pb563_switch_log.mjs, and a guard nothing can red is a comment:

  M-1  remove the nuke_switch case entirely: the toast's sentence never reaches the Log.
       -> "blue logged 0 switch lines for one strike"
  M-2  push the sentence UNTAGGED: Msg level 0 would paint it, which is the gating AC broken.
       -> "blue switch line is untagged, so Msg level 0 would paint it"
  M-3  drop the empty-list guard: the wanted>0 / no-city-swayable event is filed as if it were a
       switch, so a strike that moved nothing claims a switch row.
       -> "the no-city sentence was filed as a switch line"

The node driver is INLINED here on purpose: a mutant harness must not depend on another ticket's
gate directory. Usage:  python3 web/test/mutants/pb563_switch_log_mutants.py [--worktree <path>] [--log <path>]
The tree must be clean before and after; every file is restored byte-for-byte.
"""
import pathlib
import re
import subprocess
import sys
import tempfile

from _harness import battery

WT, LOG = battery("pb563_switch_log_mutants", env_prefix="PB563")

LOG_MJS = WT / "web/server/log.mjs"

DRIVER_SRC = """\
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(process.argv[2] || process.cwd());
const file = process.argv[3];
if (!file) {
  console.error("usage: node run-node.mjs <repo-root> <node-file>");
  process.exit(64);
}
const mod = await import(pathToFileURL(path.join(root, "web", "test", "nodes", file)).href);
await mod.run({
  fail: (message) => {
    throw new Error(message);
  },
});
console.log("ONE_CTX_OK " + file);
"""

_driver_dir = pathlib.Path(tempfile.mkdtemp(prefix="pb563-driver-"))
DRIVER = _driver_dir / "run-node.mjs"
DRIVER.write_text(DRIVER_SRC)

CASE = '      case "nuke_switch": {'
GUARD = "        if (!turned.length || !text) break;"
PUSH = '        push(text, "serious", "switch:" + String(event.side) + ":" + String(event.detonated));'

MUTANTS = [
    ("M-1-the-case-is-gone", LOG_MJS, CASE,
     '      case "nuke_switch_OFF": { // MUTANT M-1: the line is not logged',
     "logged 0 switch lines for one strike"),
    ("M-2-the-line-is-untagged", LOG_MJS, PUSH,
     '        push(text, null, "switch:" + String(event.side) + ":" + String(event.detonated)); // MUTANT M-2',
     "is untagged, so Msg level 0 would paint it"),
    ("M-3-a-no-city-strike-is-logged", LOG_MJS, GUARD,
     "        if (!text) break; // MUTANT M-3: the empty switch list is logged",
     "the no-city sentence was filed as a switch line"),
]

MARKERS = ("MUTANT M-1", "MUTANT M-2", "MUTANT M-3")


def run_node(node):
    proc = subprocess.run(
        ["node", str(DRIVER), str(WT), node], cwd=str(WT),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
    )
    return proc.returncode, proc.stdout


def main():
    rows = []
    rc, out = run_node("pb563_switch_log.mjs")
    rows.append(("M0-clean-tree", "PASS" if rc == 0 else "FAIL(GREEN REQUIRED)", rc, out))
    if rc != 0:
        print("the clean tree is already red - mutants prove nothing")
    for name, path, old, new, needle in MUTANTS:
        original = path.read_bytes()
        text = original.decode("utf-8")
        if text.count(old) != 1:
            rows.append((name, "FAIL(NOT FOUND x%d)" % text.count(old), None, ""))
            continue
        path.write_bytes(text.replace(old, new).encode("utf-8"))
        try:
            rc, out = run_node("pb563_switch_log.mjs")
        finally:
            path.write_bytes(original)
        ok = rc != 0 and needle in out
        verdict = "PASS(red: %s)" % needle if ok else "FAIL(%s)" % (
            "green" if rc == 0 else "red without the expected arm")
        rows.append((name, verdict, rc, out))

    for marker in MARKERS:
        if any(marker in path.read_text(encoding="utf-8", errors="replace")
               for path in (LOG_MJS,)):
            rows.append(("M-markers-gone", "FAIL(A MARKER SURVIVED: %s)" % marker, None, ""))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, rc, out) for name, verdict, rc, out in rows))
    for name, verdict, rc, out in rows:
        tail = ""
        if rc not in (0, None):
            hit = re.search(r"Error: .*", out)
            tail = "  <- " + hit.group(0)[:160] if hit else ""
        print("%-42s %s%s" % (name, verdict, tail))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    print("\n%d mutants, %d red as required, %d wrong" % (len(MUTANTS), len(rows) - 1 - len(bad), len(bad)))
    return 1 if bad else 0


if __name__ == "__main__":
    raise SystemExit(main())
