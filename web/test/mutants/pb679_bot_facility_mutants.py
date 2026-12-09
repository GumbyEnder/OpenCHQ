#!/usr/bin/env python3
"""PB-679 mutant battery - one mutation per observable, each must red the named token.

Subject: web/test/nodes/pb679_bot_facility_log.mjs, driven through web/test/run-one-node.mjs.
No HTTP.

Rows:
  clean                    untouched tree: green, ONE_CTX_OK
  M-1-type-renamed         the filed row's type is not "bot_facility", so no entry exists
                                                                     -> PB679-entry
  M-2-path-on-row          the filed row carries the order's PATH (the fog leak this card forbids)
                                                                     -> PB679-fields
  M-3-console-dropped      the operator's console line is dropped      -> PB679-console
  M-4-cell-shifted         the row's cell is the cell NEXT to the site, not the site's own
                                                                     -> PB679-fields
  M-5-round-zeroed         the row's round is written as 0             -> PB679-entry
  M-6-filed-after-march    the entries are filed after the march rows instead of in the pass's own
                           order (the facility pass runs BEFORE the normal pass, 107e:1256-1265)
                                                                     -> PB679-before

Usage:  python3 web/test/mutants/pb679_bot_facility_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb679_bot_facility_mutants", env_prefix="PB679")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb679_bot_facility_log.mjs"
RUNNER = "web/test/run-one-node.mjs"
LOBBY = "web/server/lobby.mjs"

TYPE_HEAD = '                type: "bot_facility",\n'
TYPE_MUTANT = '                type: "bot_facility_MUTANT", // MUTANT M-1: the entry has no type\n'

PATH_HEAD = '                type: "bot_facility",\n'
PATH_MUTANT = ('                type: "bot_facility",\n'
               '                path: event.path, // MUTANT M-2: the order\'s route rides the row\n')

CONSOLE_HEAD = ('              console.log(`bot ${room.id} r${Number(room.match.round) + 1} '
                'facility ${event.side} site ${event.siteId} at ${at}`);\n')
CONSOLE_MUTANT = '              // MUTANT M-3: the operator\'s console line is dropped\n'

CELL_HEAD = '                cell: cell ? { x: Number(cell.x), y: Number(cell.y) } : null,\n'
CELL_MUTANT = '                cell: cell ? { x: Number(cell.x) + 1, y: Number(cell.y) } : null, // M-4\n'

ROUND_HEAD = ('              room.botActions.push({\n'
              '                round: Number(room.match.round) + 1,\n'
              '                type: "bot_facility",\n')
ROUND_MUTANT = ('              room.botActions.push({\n'
                '                round: 0, // MUTANT M-5: the row carries no round\n'
                '                type: "bot_facility",\n')

ORDER_HEAD = ('          for (const event of issued) {\n'
              '            if (event.type === "bot_buy") {\n')
ORDER_MUTANT = ('          for (const event of [...issued].sort((a, b) =>\n'
                '            (a.type === "bot_facility" ? 1 : 0) - (b.type === "bot_facility" ? 1 : 0))) {\n'
                '            // MUTANT M-6: the entry is filed after the march instead of before it\n'
                '            if (event.type === "bot_buy") {\n')

MUTANTS = [
    ("M-1-type-renamed", LOBBY, TYPE_HEAD, TYPE_MUTANT, "PB679-entry"),
    ("M-2-path-on-row", LOBBY, PATH_HEAD, PATH_MUTANT, "PB679-fields"),
    ("M-3-console-dropped", LOBBY, CONSOLE_HEAD, CONSOLE_MUTANT, "PB679-console"),
    ("M-4-cell-shifted", LOBBY, CELL_HEAD, CELL_MUTANT, "PB679-fields"),
    ("M-5-round-zeroed", LOBBY, ROUND_HEAD, ROUND_MUTANT, "PB679-entry"),
    ("M-6-filed-after-march", LOBBY, ORDER_HEAD, ORDER_MUTANT, "PB679-before"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=900,
    )
    return proc.returncode, proc.stdout


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    baseline = dirty_set()
    rows = []
    rc, out = run_node()
    clean_ok = rc == 0 and "ONE_CTX_OK" in out
    rows.append((NODE_FILE + "-clean", "PASS" if clean_ok else "FAIL(GREEN REQUIRED: rc=" + str(rc) + ")", rc, out))
    if not clean_ok:
        print("the clean tree is already red for %s - the mutants prove nothing" % NODE_FILE)

    for name, rel, old, new, marker in MUTANTS:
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
        named = marker in out and "ONE_CTX_FAIL" in out
        if rc != 0 and named and restored and not drift:
            verdict = "PASS(red " + marker + ")"
        else:
            reasons = []
            if rc == 0:
                reasons.append("green")
            elif not named:
                reasons.append("the failure does not name " + marker)
            if not restored:
                reasons.append("the file was not restored")
            if drift:
                reasons.append("the worktree's dirty set moved")
            verdict = "FAIL(" + "; ".join(reasons) + ")"
        rows.append((name, verdict, rc, out))

    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(
            "=== %s rc=%s\n%s" % (name, code, body) for name, verdict, code, body in rows))
    for name, verdict, code, body in rows:
        print("%-40s %s" % (name, verdict))
    wrong = [row for row in rows if not row[1].startswith("PASS")]
    print("\nPB679_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    sys.exit(main())
