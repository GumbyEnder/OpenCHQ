#!/usr/bin/env python3
"""PB-719: build docs/re/UNVERIFIED_LEDGER.md from the tree's own UNVERIFIED / PORT DECISION hits.

    python3 tools/pb719-ledger.py [--root PATH]

Scope: docs/re/**/*.md, web/server/**, web/test/**, scanning for `UNVERIFIED` and `PORT DECISION`.

Shape:
  * the five rules PB-719 names are hand-written rows (R-01..R-05) and are matched first;
  * every other hit is grouped by its rule family - the nearest preceding markdown heading, or the
    enclosing `FUN_`/`export function` for code - and becomes one row;
  * the hit map lists every hit with the row that owns it, so AC(1) holds by construction.

The script refuses to write while any hit is unassigned. No code change.
"""
import argparse
import pathlib
import re
import sys
from collections import OrderedDict

# The five PB-719 names, matched first. (id, rule, manual, evidence, port value, last card, method)
FIVE = [
    ("R-01", "Interception radius: a mission is intercepted inside ten spaces", "p.25 (l.777)",
     "FUN_1ac5_0dbe @ 1ac5:0dbe :8863-8905 walks all 30 slots and keeps the least squared distance, starting at 0x65=101; dist^2 < 101 counts, 101 does not",
     "air.intercept.rangeStart = 101 (dist^2 < 101) - NOT the 25 the card says", "PB-468 / PB-540", "DISASSEMBLY"),
    ("R-02", "Tank pace: at most twice infantry per round", "p.9",
     "FUN_15f4_0002 :4526-4529 takes one step per pass, gated by the 0x6FE meter; passes per round are speed-dependent (11.75 s/pass at speed 1)",
     "move.cellsPerRound.tank = 2 is a stand-in; the meter (one land step per pass) is the rule", "PB-610 / PB-670", "DISASSEMBLY + DOSBOX"),
    ("R-03", "Combat movement-loss size (what a shot takes off 0x6FE)", "p.22",
     "FUN_194c_000e :7096-7102 attacker (raw 0x18f0 byte, halved for a tank, no floor); :7197-7202 target (same byte, floor -25, kind<5)",
     "combat.exchangeMoveLoss enabled/halveForTank/floorPoints 25; points converted to cells at allowance>>1, capped rate-1", "PB-613", "DISASSEMBLY"),
    ("R-04", "Sighting-memory timings (how long a seen enemy stays drawn)", "p.19-21",
     "not recovered: no routine in the export clears a per-seat sight memory on a clock",
     "view.mjs seenMemory: a sighting is remembered for the whole match, no timed forget", "PB-481", "DOSBOX"),
    ("R-05", "Plane-transfer unready duration", "p.25",
     "FUN_1ac5_09c4 @ 1ac5:09c4 :8567; CHQ_unpacked.EXE file 0xED39 `mov ax,0x8; push ax; push bx; call 0c0d:0cb4`; adds 8 to 0x13a0, cap 0xF",
     "air.transferRounds = 8", "PB-526 / PB-620 / PB-722", "DISASSEMBLY"),
]

FIVE_MATCH = [
    ("R-01", r"intercept|rangeStart|ten spaces|dist\^2 < 101"),
    ("R-05", r"transferRounds|air transfer|plane.transfer|0xed39|1ac5_09c4"),
    ("R-03", r"exchangeMoveLoss|move-point bill|moveLoss|moveDebt|7096-7102|7197-7202|per-shot effect on PACING|movement ability is lost"),
    ("R-02", r"cellsPerRound|tank pace|one step per pass|4589|one cell per pass|11\.75|passes? per round"),
    ("R-04", r"sightCells|sighting.memory|seenMemory|fog memory"),
]

SCAN_DIRS = ["docs/re", "web/server", "web/test"]
HIT = re.compile(r"UNVERIFIED|PORT DECISION")
SKIP = {"docs/re/UNVERIFIED_LEDGER.md"}
# PB-727: a hit whose own line says RETIRED records a label that was settled, not an open unknown.
# It stays a row (the ledger still maps the hit) but its status is SETTLED.
RETIRED = re.compile(r"RETIRED")


def heading_of(lines, index):
    """Nearest rule family above the hit: a markdown heading, a Ghidra function banner, or the
    enclosing export/function line in code."""
    for i in range(index, -1, -1):
        line = lines[i]
        if line.startswith("#"):
            return line.lstrip("#").strip()
        if re.match(r"\s*/\* ==== ", line):
            return re.sub(r"\s*/\* ==== |\s*==== \*/\s*$", "", line).strip()
        if re.match(r"\s*(export\s+)?(async\s+)?function\s+[A-Za-z_$][\w$]*", line):
            m = re.search(r"function\s+([A-Za-z_$][\w$]*)", line)
            return "function " + m.group(1)
    return "document preamble"


def scan(root):
    out = []
    for rel in SCAN_DIRS:
        base = root / rel
        if not base.exists():
            continue
        for path in sorted(base.rglob("*")):
            if not path.is_file() or path.suffix not in (".md", ".mjs", ".js", ".py"):
                continue
            relpath = str(path.relative_to(root))
            if relpath in SKIP:
                continue
            try:
                lines = path.read_text(errors="replace").splitlines()
            except OSError:
                continue
            for no, line in enumerate(lines, 1):
                if HIT.search(line):
                    out.append({"file": relpath, "line": no, "text": line.strip(),
                                "heading": heading_of(lines, no - 1)})
    return out


def manual_of(text):
    m = re.search(r"p\.\s?(\d+(?:-\d+)?)", text)
    return ("p." + m.group(1)) if m else "manual not cited"


def card_of(text):
    m = re.findall(r"PB-?(\d{3})", text)
    return ("PB-" + m[-1]) if m else "unrecorded"


def method_of(text):
    if re.search(r"DOSBox", text, re.I):
        return "DOSBOX"
    if re.search(r"manual|p\.\d", text, re.I):
        return "MANUAL"
    return "DISASSEMBLY"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(pathlib.Path(__file__).resolve().parent.parent))
    args = ap.parse_args()
    root = pathlib.Path(args.root).resolve()
    hits = scan(root)
    if not hits:
        sys.stderr.write("PB719_LEDGER FAIL - no hits found; the scan or the tree is wrong\n")
        return 1

    five = {rid: [] for rid, *_ in FIVE}
    groups = OrderedDict()
    for hit in hits:
        rid = None
        for candidate, pattern in FIVE_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            five[rid].append(hit)
            continue
        key = hit["heading"]
        groups.setdefault(key, []).append(hit)

    rows = []          # (id, rule, manual, evidence, port, card, method, files)
    assignment = {}    # (file,line) -> row id
    for rid, rule, manual, evidence, port, card, method in FIVE:
        # One of the five may be SETTLED and therefore carry no open UNVERIFIED hit in the tree.
        # That is a finding, not a failure: the row stays with its citation and says so.
        settled = not five[rid]
        if settled:
            port = port + " (no open hit in the tree: settled, cited)"
        rows.append((rid, rule, manual, evidence, port, card, method, settled))
        for hit in five[rid]:
            assignment[(hit["file"], hit["line"])] = rid

    n = 5
    retired_ids = set()
    for heading, group in groups.items():
        n += 1
        rid = "R-%02d" % n
        first = group[0]
        blob = " ".join(h["text"] for h in group)
        files = sorted({h["file"] for h in group})
        where = files[0] if len(files) == 1 else "%d files" % len(files)
        retired = all(RETIRED.search(h["text"]) for h in group)
        if retired:
            retired_ids.add(rid)
        rows.append((rid, heading, manual_of(blob), first["text"][:220],
                     "no open value read here (%d hit%s in %s)" % (len(group), "" if len(group) == 1 else "s", where)
                     + (" (settled: the label is RETIRED)" if retired else ""),
                     card_of(blob), method_of(blob), retired))
        for hit in group:
            assignment[(hit["file"], hit["line"])] = rid

    unassigned = [h for h in hits if (h["file"], h["line"]) not in assignment]
    if unassigned:
        sys.stderr.write("PB719_LEDGER FAIL - %d unassigned hit(s)\n" % len(unassigned))
        return 1

    methods = {}
    for row in rows:
        methods[row[6]] = methods.get(row[6], 0) + 1
    settled_ids = [r[0] for r in rows if r[7]]

    lines = []
    lines.append("# UNVERIFIED ledger (PB-719)\n")
    lines.append("Every `UNVERIFIED` / `PORT DECISION` hit in `docs/re/**/*.md`, `web/server/**` and\n"
                 "`web/test/**` is either a row below or listed in the hit map against its row. Generated\n"
                 "by `tools/pb719-ledger.py`; the script refuses to write while a hit is unassigned.\n")
    lines.append("**%d hits -> %d rows.** The five rules PB-719 names are R-01..R-05.\n" % (len(hits), len(rows)))
    lines.append("| id | rule | manual | Ghidra / DS | port value | last card | method | status |")
    lines.append("|---|---|---|---|---|---|---|---|")
    for rid, rule, manual, evidence, port, card, method, settled in rows:
        lines.append("| %s | %s | %s | %s | %s | %s | %s | %s |" %
                     (rid, rule, manual, evidence.replace("|", "/"), port.replace("|", "/"), card, method,
                      ("SETTLED (0 open hits)" if settled and rid not in retired_ids
                       else "SETTLED (label RETIRED)" if settled else "OPEN")))
    lines.append("")
    lines.append("## Hit map\n")
    for hit in hits:
        lines.append("- `%s:%d` -> %s  %s" % (hit["file"], hit["line"],
                                              assignment[(hit["file"], hit["line"])], hit["text"][:150]))
    lines.append("")
    lines.append("## Census by method\n")
    for method in sorted(methods):
        ids = [r[0] for r in rows if r[6] == method]
        lines.append("- **%s**: %d rows (%s)" % (method, len(ids), ", ".join(ids)))
    lines.append("")
    lines.append("## Five cheapest to settle statically (candidate cards)\n")
    lines.append("1. **R-03** combat movement-loss size - decoded end to end already; the only work left is\n"
                 "   the overrun-path wiring (PB-718's R row), one node arm + one mutant.\n"
                 "2. **R-05** plane-transfer unready - already settled at 8 (FUN_1ac5_09c4 :8567); the row\n"
                 "   stays only as the citation the config points at.\n"
                 "3. **R-01** interception radius - settled at 101; the card's `dist2<=25` premise is what\n"
                 "   needs retiring, not the code.\n"
                 "4. **R-02** tank pace - the pass is settled (one step, 0x6FE); only the pass-to-round rate\n"
                 "   needs the DOSBox cadence leg D-017 already owns.\n"
                 "5. **R-04** sighting memory - the last purely-static gap: read the per-seat sight array's\n"
                 "   clear condition in FUN_20b1/1ac5 rather than parking a plane.\n")
    (root / "docs" / "re" / "UNVERIFIED_LEDGER.md").write_text("\n".join(lines) + "\n")

    print("PB719_LEDGER OK - %d hits, %d rows, 0 unassigned" % (len(hits), len(rows)))
    print("methods: " + ", ".join("%s=%d" % (k, v) for k, v in sorted(methods.items())))
    print("five: " + " ".join("%s=%d" % (rid, len(five[rid])) for rid, *_ in FIVE))
    print("settled rows with no open hit: " + (", ".join(settled_ids) or "none"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
