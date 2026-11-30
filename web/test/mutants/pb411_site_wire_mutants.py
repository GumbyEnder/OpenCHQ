#!/usr/bin/env python3
"""PB-411 mutant battery - put the spread back, and the seat-wire pin must red.

PB-411's subject is the seat's site table: an explicit field list instead of `{ ...site }`, so a
server-side bookkeeping marker (PB-194's `oilCutRound`) cannot reach either seat by being written.
web/test/nodes/pb411_site_wire_keys.mjs owns the arms. Two mutants, and what each one reds, as
measured on this node:

  M-1 the-spread-returns      the seat view goes back to `{ ...site }`
                              -> (b) red FIRST; the node throws there, so (c) is unreached even
                                 though a spread puts oilCutRound off-contract and would red (c) on
                                 its own; (d) stays GREEN, a spread loses no value.
  M-2 a-field-falls-off-wire  siteKind is dropped from the field list
                              -> (d) red on the node's whole sentence,
                                 `(d) blue's site 0 reads siteKind=undefined, the match holds "base"`;
                                 (b) stays GREEN, nothing leaked.

M-2's declared arm IS that failure sentence end to end (the sentence the node raises for the first
mismatching field, so the substring test below is equality for this row); a fragment like "reads
siteKind=" would credit the arm off any line that happened to carry it.

That pair is what tells "a marker escaped" (M-1: (b) red, (d) green) from "the page lost a field"
(M-2: (b) green, (d) red). It is NOT (c)-green under M-1: (c) never runs in that run, and the
docstring above now says so instead of claiming a split the node cannot reach.

"red as required" means rc != 0 AND the named arm's own sentence appears on the node's FAIL line -
one FAIL line, matched by sentence, not a short token anywhere in the output. The clean tree is
graded first.

Usage:  python3 web/test/mutants/pb411_site_wire_mutants.py [--worktree <path>] [--log <path>]
The tree's dirty set is snapshotted before the first plant and must be identical after every
restore. OPENCHQ_DATA (the extracted board) is inherited.
"""
import os
import pathlib
import re
import subprocess
import sys

argv = sys.argv[1:]
WT = None
LOG = os.environ.get("PB411_LOG", "")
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
    WT = pathlib.Path(rest[0] if rest else os.environ.get("PB411_WT", ".")).resolve()
if not (WT / "web").is_dir():
    print("not a worktree: " + str(WT))
    sys.exit(64)

NODE = "pb411_site_wire_keys.mjs"
RUNNER = "web/test/run-one-node.mjs"

MUTANTS = [
    (
        "M-1-the-spread-returns", "web/server/view.mjs",
        "    .map((site) => siteOnTheWire(site));",
        "    .map((site) => ({ ...site }));  // MUTANT M-1: the spread returns",
        "(b) blue's view carries oilCutRound",
    ),
    (
        "M-2-a-field-falls-off-the-wire", "web/server/view.mjs",
        '  "id", "name", "x", "y", "country_id", "country", "kind", "type", "siteKind", "region", "port",',
        '  "id", "name", "x", "y", "country_id", "country", "kind", "type", "region", "port",  // MUTANT M-2: siteKind off the wire',
        '(d) blue\'s site 0 reads siteKind=undefined, the match holds "base"',
    ),
]


def run_node():
    proc = subprocess.run(["node", RUNNER, str(WT), NODE], cwd=str(WT), env=dict(os.environ),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=180)
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(WT), stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def failure_messages(out):
    """The node's own failure sentence(s), as the single-node runner raises them.

    run-one-node.mjs throws, so a red run prints `Error: <node>: <message>`; the arm's sentence is
    the <message> half. Matching there (not anywhere in the output) is what stops a stack trace or a
    log line from crediting an arm the node never reached."""
    pattern = re.compile(r"^Error: " + re.escape(NODE.rsplit(".mjs", 1)[0]) + r": (.*)$")
    found = []
    for line in out.splitlines():
        hit = pattern.match(line)
        if hit:
            found.append(hit.group(1))
    return found


def main():
    baseline = dirty_set()
    rows = []
    logs = []

    rc, out = run_node()
    clean_ok = rc == 0 and not failure_messages(out)
    rows.append((NODE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED)", rc))
    if not clean_ok:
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
            restored = target.read_bytes() == original
            drift = dirty_set() != baseline
        fails = failure_messages(out)
        red_ok = rc != 0 and len(fails) == 1 and arm in fails[0]
        if red_ok and restored and not drift:
            verdict = "PASS(red %s)" % arm
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif len(fails) != 1:
                reasons.append("%d failure line(s)" % len(fails))
            elif arm not in fails[0]:
                reasons.append("no failure line carrying " + arm + ": " + fails[0][:120])
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name + " -> node", verdict, rc))
        logs.append("===== " + name + " (node, rc=" + str(rc) + ")\n" + out)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-52s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB411_MUTANTS " + ("OK" if not bad else "FAIL") + " - " + str(len(rows) - len(bad)) +
          "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
