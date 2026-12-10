#!/usr/bin/env python3
"""PB-710 mutant battery - one mutation per rule, each must red the named token.

Subject: web/test/nodes/pb710_sitetype.mjs, driven through web/test/run-one-node.mjs. No HTTP.

Rows:
  clean                          untouched tree: green, ONE_CTX_OK
  M-1-creation-skips-era-table   openMatch copies the caller's roster again, so a board opened from
                                 the type-less asset list never gains `type` or the file's owner
                                                                              -> PB710-create-type
                                                                              and PB710-save-equal
  M-2-record-drops-type-byte     creation applies the table and then does not write `type` on the
                                 site record (the literal "re-drop the type byte")
                                                                              -> PB710-create-type
  M-3-reload-drops-drawn-capital unpackMatch no longer re-applies the drawn capitals' subtype, so a
                                 2023 room pays by the table's 3/4 after a load
                                                                              -> PB710-drawn-capital

Usage:  python3 web/test/mutants/pb710_sitetype_mutants.py [--worktree PATH] [--log PATH]
"""
import pathlib
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb710_sitetype_mutants", env_prefix="PB710")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

NODE_FILE = "pb710_sitetype.mjs"
RUNNER = "web/test/run-one-node.mjs"
MATCH = "web/server/match.mjs"
ROOMS = "web/server/rooms.mjs"

SOURCE_HEAD = ("  const source = generated && generated.sites.length || options.eraOpening === false\n"
               "    ? raw\n"
               "    : applyEraOpening(raw, year);")
SOURCE_MUTANT = "  const source = raw; // MUTANT M-1: creation copies the caller's roster again"

TYPE_HEAD = "    ...(site.type === undefined ? {} : { type: site.type }),"
TYPE_MUTANT = "    // MUTANT M-2: the record drops the subtype the table just applied"

CAPITAL_HEAD = "  applyCapitalSubtypes(match);"
CAPITAL_MUTANT = "  // MUTANT M-3: the reload drops the drawn capital's subtype"

MUTANTS = [
    ("M-1-creation-skips-era-table", MATCH, SOURCE_HEAD, SOURCE_MUTANT, "PB710-create-type"),
    ("M-2-record-drops-type-byte", MATCH, TYPE_HEAD, TYPE_MUTANT, "PB710-create-type"),
    ("M-3-reload-drops-drawn-capital", ROOMS, CAPITAL_HEAD, CAPITAL_MUTANT, "PB710-drawn-capital"),
]


def run_node():
    import os
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), NODE_FILE], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=1800,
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
    print("\nPB710_MUTANTS " + ("OK" if not wrong else "FAIL") + " - " +
          str(len(rows) - len(wrong)) + "/" + str(len(rows)) + " rows as required")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        print("FAIL pb710_sitetype_mutants :: %s: %s" % (type(exc).__name__, exc))
        sys.exit(1)
