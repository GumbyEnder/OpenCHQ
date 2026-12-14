#!/usr/bin/env python3
"""PB-799 mutant battery - the layout reader against the committed table.

web/test/nodes/pb799_layout_coverage.mjs runs `tools/pb633_layout.py --json` per era and compares the
rows it prints with web/data/dispositions.json, ordered, per side (kind, x, y), plus the 1942
`--self-check`.

Mutants (the card's two, plus the PB-792-regression one):
  M-1-1986-blue-row-moved      dispositions.json: 1986 blue row 0 x 157 -> 159   -> red naming 1986 blue row 0
  M-2-1986-red-air-dropped     the six 1986 red aircraft rows deleted           -> red naming 1986 red
  M-3-with-air-default-cut     pb633_layout.py: with_air=True -> with_air=False -> red naming 1942 (and 1986)

"red by name" means rc != 0 AND the node's own sentence, which carries the era, the side and the
record index. A crash with no named row is not a red. The clean tree is graded first and every
mutant is restored byte-for-byte (md5 checked).

Usage:  python3 web/test/mutants/pb799_layout_coverage_mutants.py [--worktree <path>] [--log <path>]
"""

import hashlib
import json
import pathlib
import re
import subprocess

from _harness import battery

WT, LOG = battery("pb799_layout_coverage_mutants", env_prefix="PB799")
LOG_PATH = pathlib.Path(LOG) if LOG else None

NODE = "pb799_layout_coverage.mjs"
RUNNER = "web/test/run-one-node.mjs"
DATA = "web/data/dispositions.json"
TOOL = "tools/pb633_layout.py"


def md5_bytes(raw):
    return hashlib.md5(raw).hexdigest()


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(WT), NODE],
        cwd=str(WT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=300,
    )
    return proc.returncode, proc.stdout


def named(output, *needles):
    return all(n in output for n in needles)


def clean_arm():
    rc, out = run_node()
    ok = rc == 0 and "PB799_LAYOUT_COVERAGE_OK" in out
    return ok, rc, out


def move_1986_blue_row():
    path = WT / DATA
    sheet = json.loads(path.read_text(encoding="utf-8"))
    row = sheet["1986"]["blue"][0]
    row["x"] = int(row["x"]) + 2
    path.write_text(json.dumps(sheet, indent=1) + "\n", encoding="utf-8")


def drop_1986_red_air():
    path = WT / DATA
    sheet = json.loads(path.read_text(encoding="utf-8"))
    sheet["1986"]["red"] = [r for r in sheet["1986"]["red"] if str(r.get("kind")) != "aircraft"]
    path.write_text(json.dumps(sheet, indent=1) + "\n", encoding="utf-8")


def cut_with_air_default():
    path = WT / TOOL
    text = path.read_text(encoding="utf-8")
    old = "def rows_for(era, directory, with_air=True):"
    new = "def rows_for(era, directory, with_air=False):  # MUTANT M-3"
    assert old in text, "M-3 anchor missing"
    path.write_text(text.replace(old, new, 1), encoding="utf-8")


MUTANTS = [
    ("M-1-1986-blue-row-moved", lambda: move_1986_blue_row(),
     lambda out: named(out, "1986 blue row 0: table")),
    ("M-2-1986-red-air-dropped", lambda: drop_1986_red_air(),
     lambda out: named(out, "1986 red: the table holds 35 rows, the reader 41")),
    ("M-3-with-air-default-cut", lambda: cut_with_air_default(),
     lambda out: named(out, "1942 blue: the table holds 36 rows, the reader 29")),
]


def main():
    rows = []
    logs = []
    print("worktree=%s" % WT, flush=True)

    ok, rc, out = clean_arm()
    rows.append(("CLEAN", "PASS" if ok else "FAIL(GREEN REQUIRED)", rc))
    logs.append(("clean", out))
    print("CLEAN rc=%s %s" % (rc, "PASS" if ok else "FAIL(GREEN REQUIRED)"), flush=True)
    if not ok:
        print(out[-3000:])
        print("FAIL pb799_layout_coverage_mutants :: the clean tree is not green, mutants are not graded")
        return 1

    for name, mutate, expect in MUTANTS:
        targets = [(WT / DATA), (WT / TOOL)]
        originals = {p: p.read_bytes() for p in targets if p.exists()}
        try:
            mutate()
            rc, out = run_node()
        finally:
            restored = True
            for p, raw in originals.items():
                p.write_bytes(raw)
                restored = restored and md5_bytes(p.read_bytes()) == md5_bytes(raw)
        verdict = "PASS" if (rc != 0 and expect(out)) else (
            "FAIL(CRASH, NOT RED)" if "node test pb799_layout_coverage:" not in out
            else "FAIL(NOT RED BY NAME)")
        rows.append((name, verdict, rc))
        logs.append((name, out))
        print("%s rc=%s %s restored=%s" % (name, rc, verdict, restored), flush=True)

    bad = [r for r in rows if r[1] != "PASS"]
    summary = " ".join("%s=%s" % (r[0], r[1]) for r in rows)
    print("PB799_LAYOUT_COVERAGE_MUTANTS %s — %d arms, %d failed" % ("OK" if not bad else "FAIL", len(rows), len(bad)))
    print(summary)
    if LOG_PATH:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("w", encoding="utf-8") as fh:
            fh.write(summary + "\n")
            for name, text in logs:
                fh.write("\n==== %s ====\n%s\n" % (name, text))
    if bad:
        for name, text in logs:
            print("---- %s ----\n%s" % (name, text[-2500:]))
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
