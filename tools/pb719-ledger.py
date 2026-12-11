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

# The five PB-719 names, matched first.
# (id, rule, manual, evidence, port value, last card, method, ruling, detail)
# PB-728: every one of the five carries a RULING now - either the Ghidra function + line span that
# settles it, or the exact DOSBox experiment that would. `detail` is printed verbatim in the
# PB-728 section so the next reader never re-derives the row.
FIVE = [
    ("R-01", "Interception radius: a mission is intercepted inside ten spaces", "p.25 (l.777)",
     "FUN_1ac5_0dbe :8731-8733 seeds local_e = 0x65 (101); FUN_1ac5_1206 :8863-8905 walks all 0x1e=30 air slots and keeps the least squared distance, accepting while dist^2 < 101; 101 does not count",
     "air.intercept.rangeStart = 101 (dist^2 < 101) - NOT the 25 the card says", "PB-468 / PB-540", "DISASSEMBLY",
     "VERIFIED",
     "Two functions, not one: the 101 is pushed in FUN_1ac5_0dbe (:8732 `local_e = 0x65`) and the scan is FUN_1ac5_1206 (:8882-8886 `local_8 < local_4` keeps the least, :8903 `local_a < 0x1e` bounds the 30 slots). The doubling of an unready candidate is gated by `0x19 < 101` (:8875), so at this seed it applies. The earlier cite folded both into one span."),
    ("R-02", "Tank pace: at most twice infantry per round", "p.9",
     "FUN_15f4_0002 :4517-4529 takes one land step per pass while the 0x6FE meter covers the terrain price (`uVar10 <= *(int*)(slot*2+0x6fe)`, then subtract); passes per round are speed-dependent (11.75 s/pass at speed 1)",
     "move.cellsPerRound.tank = 2 is a stand-in; the meter (one land step per pass) is the rule", "PB-610 / PB-670", "DISASSEMBLY + DOSBOX",
     "DOSBOX",
     "The pass is VERIFIED (one step per pass, gated by 0x6FE; FUN_15f4_0002 :4517-4529). What is NOT read from the bytes is the pass-to-ROUND rate, which is the DOSBox cadence leg D-017 owns: 1986, Blue, speed 1, one tank on plains at 100 points ordered two cells away; DOSBox debugger `bp 15f4:4526` counting hits per round (the game's round clock is the war-room pass loop), expected one hit per pass and 0x6fe debited once per pass by the plains price; then repeat at speed 4 and at 1942. The answer is passes/round = round_seconds / pass_seconds, and 11.75 s/pass at speed 1 is the number to confirm or replace."),
    ("R-03", "Combat movement-loss size (what a shot takes off 0x6FE)", "p.22",
     "FUN_194c_000e :7096-7102 attacker (raw 0x18f0 byte, `uVar5 == 2` halves it, no floor, only when kind < 5); :7197-7202 target (`*0x6fe - param_3`, floored at -0x19 = -25, stored only when kind < 5)",
     "combat.exchangeMoveLoss enabled/halveForTank/floorPoints 25; points converted to cells at allowance>>1, capped rate-1; the overrun path bills both stores (PB-725)", "PB-613 / PB-725", "DISASSEMBLY",
     "VERIFIED",
     "Both stores read on decompiled.c (md5 547f99f9): attacker `uVar7 = uVar8; if (uVar5 == 2) uVar7 = bVar3 >> 1; *piVar1 -= uVar7` at :7096-7102; target `local_4 = *0x6fe - param_3; if (local_4 < -0x19) local_4 = -0x19; if (kind < 5)` at :7197-7202. The overrun path that PB-718 flagged is wired and pinned by web/test/nodes/pb725_overrun_bill.mjs (13/26, next pass 80 -> 67). The LAST open item was the pacing sentence in COMBAT.md S2.5; PB-728 retires it."),
    ("R-04", "Sighting-memory timings (how long a seen enemy stays drawn)", "p.19-21",
     "FUN_194c_061c :7307-7321 is the `+1 & 7` tick body, reached from FUN_194c_1636 :8054 (once per pass, after the writer) and FUN_15f4_0664 :4697 (once per round); FUN_194c_0832 :7500-7502 writes 1 (or 6 for a submarine); FUN_194c_0486 :7268 zeroes it on death",
     "view.tickSightMemory: six tick steps for a surface unit, one for a submarine, per seat, snapshot coords - ported by PB-734", "PB-481 / PB-593", "DISASSEMBLY",
     "VERIFIED",
     "The timing is a 3-bit modulo-8 counter: write 1 (6 for a sub) at :7500-7502, the same-pass tick at FUN_194c_1636 :8054 ages it to 2 (7 for a sub) in the pass that painted the piece, and FUN_15f4_0664 :4697 ticks it again once per round. Read as a rule: a surface unit is drawn for six tick steps (values 2..7) and hidden on the 7th, a submarine for one (value 7) and gone on the next; a re-sighting re-seeds and never increments. The `0x1478` gate (:7323-7325) clears the low bits instead of aging them, and death zeroes the byte (:7268). PB-734 ported this (view.tickSightMemory, per seat, snapshot coords) and RETIRED this row's earlier 'seven passes' reading, which counted the seed as a drawn value and missed the same-pass tick. The round count stays UNVERIFIED until R-02's DOSBox cadence leg fixes passes per round."),
    ("R-05", "Plane-transfer unready duration", "p.25",
     "FUN_1ac5_09c4 :8567 calls FUN_1c0d_0cb4(uVar4, 8); FUN_1c0d_0cb4 :9555-9561 ADDS 8 to the low nibble of 0x13a0 and clamps at 0xF (it does not overwrite)",
     "air.transferRounds = 8", "PB-526 / PB-620 / PB-722", "DISASSEMBLY",
     "VERIFIED",
     "The push is 8 at the transfer branch (:8567, inside the `0x1478 == 0 && 0x1364 != 0` gate) and the setter stacks: `local_4 = (0x13a0 & 0xf) + param_2; if (0xf < local_4) local_4 = 0xf` (:9555-9559). So a plane already unready keeps the longer wait instead of having it shortened, which is the rule the port's config value has to mean. The 'CHQ_unpacked.EXE file 0xED39' byte in the earlier row is the same call site in the image; the decompiled line is the citation to use."),
]

FIVE_MATCH = [
    ("R-01", r"intercept|rangeStart|ten spaces|dist\^2 < 101"),
    ("R-05", r"transferRounds|air transfer|plane\.transfer|0xed39|1ac5_09c4"),
    ("R-03", r"exchangeMoveLoss|move-point bill|moveLoss|moveDebt|7096-7102|7197-7202|per-shot effect on PACING|movement ability is lost"),
    ("R-02", r"cellsPerRound|tank pace|one step per pass|4589|one cell per pass|11\.75|passes? per round"),
    ("R-04", r"sighting.memory|seenMemory|fog memory|0xc46 & 7"),
]

# PB-731: the next five rows (R-06..R-10), hand-written so their rulings survive regeneration.
# Same tuple shape as FIVE: (id, rule, manual, evidence, port value, last card, method, ruling, detail).
# ruling VERIFIED -> SETTLED (VERIFIED); ruling RETIRED -> SETTLED (label RETIRED), i.e. the sweep
# minted the row from a sentence that is not a claim.
NEXT_FIVE = [
    ("R-06", "AI.md — the original's site defence, read from the disassembly (T-015 Part B)",
     "manual not cited",
     "FUN_107e_0bd6 :1126-1268 (site loop :1173-1204, one shared action counter, budget 3); FUN_107e_1612 :1607-1657 (buy a defender at the lowest-score site, :1620-1652); FUN_107e_1750 :1661-1778 (nearest idle combat unit onto the site cell, :1695-1773)",
     "bot.mjs siteThreat / threatenedSites / defendSites / botBuy follow those three routines (AI.md s6)",
     "PB-719 / PB-731", "DISASSEMBLY",
     "RETIRED",
     "The row's own hit is AI.md:10, the document's definition sentence, not a claim — the sweep minted a row from a preamble. The substance it names is settled: the pass walks the sites and spends at most three actions (:1173-1204), the buy happens once per pass at the threatened site (:1620-1652), and the dispatch sends the nearest idle combat unit between three and fifty cells onto the site's own cell (:1695-1773). Label RETIRED; no value is owed."),
    ("R-07", "2. What counts as a threat (whose circle the 25 cells belong to)",
     "manual not cited",
     "FUN_107e_0fa4 :1304-1602: radius 20 at :1353, 15 at :1356, 25 at :1359 for the single site in 0xe47e, written at :1147 from 0x146a/0x146c; the seat table FUN_20b1_01b6 :13169 stores 17 (Paris) and 11 (Berlin)",
     "pb645_threat_seat grades the capital's 25; the port's radii live in config bot.*",
     "PB-645 / PB-731", "DISASSEMBLY",
     "VERIFIED",
     "The circle belongs to the acting seat's own home site, not to the player's seat and not to the view's centre: 0xe47e is one byte written once per AI turn (:1147) from the seat table (:13169), and the score routine reads it only in the 0x19 = 25 arm (:1359). The UI's selected_site is a different variable that holds the same slot between turns only by accident."),
    ("R-08", "5. What the unit does on arrival (what a site cell adds beyond the entrench flag)",
     "manual not cited",
     "damage: FUN_194c_000e :7030-7137 reads kind, terrain 0x836, matrix 0x18f0, side 0x7ce and strength 0x89e, and no site array; upkeep: FUN_1c0d_0656 :9291-9296 adds 0xa strength (cap 100, :9303-9305) only on a footprint site (0xc478) owned by the piece's side",
     "no port change: the port's damage row is terrain-only and repair is the readiness pass",
     "PB-731", "DISASSEMBLY",
     "VERIFIED",
     "Two effects, both read. (a) The damage exchange has NO site term: FUN_194c_000e never indexes 0x1102 or 0x10ae, so a defender on a site fights with its terrain row and its kind. (b) The upkeep pass heals 10 strength (cap 100) only on a site owned by the piece's own side — 0xc478 is the site under the piece (FUN_188b_00a4, MOV [0xc478],AX at 188b:00c8, centre plus eight ring cells, COMBAT.md s5) — and a kind-1 piece entrenches to kind 3 first (:9287-9289)."),
    ("R-09", "7. The money and price inputs (0x148e, 0x2e16): the four open sub-reads",
     "manual not cited",
     "0x148e width: store :11269-11270, read :1621, and 0x1478 written as undefined2 (:11271) then read as uint (:11276) — int is 2 bytes on this load; FUN_2dfc_1874 :25926-25987; 0x1a01 class table (COMBAT.md s6); DS:0x108 = 00 04 04 02 03 01 at :1691/:1707",
     "none of the four is ported; the reason is now 'decoded, not wired', not 'unread'",
     "PB-731", "DISASSEMBLY",
     "VERIFIED",
     "(1) No 32-bit read exists: Ghidra's int is two bytes on a 16-bit load, proved inside one function by 0x1478 written as *(undefined2 *) at :11271 and read as *(uint *) at :11276, with a side*2 stride at :1621. (2) FUN_2dfc_1874 is the readiness-countdown distributor (:25960-25987): it sums 0x10ae over friendly sites within dist^2 < 0x191, divides a price term (price*0x50)/3 by (subtype<3 sites + 1) and the site count, rounds up past the half, writes it back, and bumps the per-side cadence byte at 0x1580 clamped 0xff (:25946-25951); at era 4 it zeroes subtypes < 3 while that byte is under 6. Not a build counter and not a tally. (3) 0x1a01 is the kind->class table, so the 2 at :1721 is class 2 (tank / cargo tank), tested at :1721-1723. (4) DS:0x108 is the subtype->weight table 00 04 04 02 03 01 (file 0x329b8): capitals 4, base 2, city 3, oilfield 1, absent 0."),
    ("R-10", "9.1 Where a site's name lives (the record has no name field)",
     "manual not cited",
     "site table = four arrays 0xf5e/0x1006/0x1102/0x105a (loader FUN_20b1_1290; CBR-SET.DAT sections cbr_x/cbr_y/cbr_cn only); token (id+0x2e)<<8 at :17240 through FUN_259b_00be :18427 and FUN_259b_00f8 :18450; the 64-name table at file 0x36cb0 (DS:0x4400, ends 0x36ee9)",
     "web/server/sitenames.mjs ships the 64 names byte-pinned; ids 0x40-0x53 take the oilfield sentence",
     "PB-503 / PB-731", "DISASSEMBLY + DOSBOX",
     "VERIFIED",
     "The record has no name field: four parallel arrays, and the era file supplies cbr_x/cbr_y/cbr_cn only. The name is resolved by ID at print time — catalogue token (id+0x2e)<<8 (:17240) -> FUN_259b_00be (:18427) -> FUN_259b_00f8 (:18450) — over the 64-entry NUL table at file 0x36cb0, ids 0-63 in id order. The id-to-entry step is the measured part (tooltip captures, PB-503 / frodo 12368 s2) and is byte-pinned by pb503_sitenames.mjs. Ids 0x40-0x53 are oil fields with no name: token 0x2d, the sentence \"An oilfield in \" at file 0x36ca0, plus the country word."),
]
NEXT_MATCH = [
    ("R-06", r"site defence|T-015 Part B"),
    ("R-07", r"player's seat|view's centre|0xe47e|local_28"),
    ("R-08", r"on arrival|entrench flag|standing on a site"),
    ("R-09", r"0x148e|0x2e16|0x1a01|DS:0x108"),
    ("R-10", r"site's name|site name|0x36cb0|name table"),
]

# PB-731: two hits read like a bank row and are their own open question. They are NOT swallowed by a
# hand-written row (that would claim a settled cite for something nobody read), and they are NOT
# dropped: they fall through to the generated table and get their own OPEN row. Listed here so the
# exclusion is visible in the generator and gradeable by pb731_ledger_rows.mjs.
NOT_IN_BANK = [
    ("docs/re/START_MONEY.md", r"0x148e",
     "the ????' era's start-money VALUE (PB-265), not the width of the 0x148e field"),
    ("docs/re/STRUCTS.md", r"site_readiness_countdown",
     "what the 0x10ae countdown means to the interface, not where a site's name lives"),
]


def out_of_bank(hit):
    for file_pat, text_pat, _reason in NOT_IN_BANK:
        if re.search(file_pat, hit["file"]) and re.search(text_pat, hit["text"], re.I):
            return True
    return False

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
    next_five = {rid: [] for rid, *_ in NEXT_FIVE}
    groups = OrderedDict()
    for hit in hits:
        rid = None
        if out_of_bank(hit):
            groups.setdefault(hit["heading"], []).append(hit)
            continue
        for candidate, pattern in FIVE_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            five[rid].append(hit)
            continue
        for candidate, pattern in NEXT_MATCH:
            if re.search(pattern, hit["text"], re.I):
                rid = candidate
                break
        if rid:
            next_five[rid].append(hit)
            continue
        key = hit["heading"]
        groups.setdefault(key, []).append(hit)

    rows = []          # (id, rule, manual, evidence, port, card, method, status)
    assignment = {}    # (file,line) -> row id
    five_status = {}
    for rid, rule, manual, evidence, port, card, method, ruling, detail in FIVE:
        # A VERIFIED row with no open hit reads SETTLED; a row whose remaining work is a runtime
        # measurement reads OPEN with its experiment, however many hits it still carries.
        row_hits = five[rid]
        if ruling == "VERIFIED":
            status = "SETTLED (VERIFIED)"
        else:
            status = "OPEN: needs DOSBox"
        if row_hits:
            status += " (%d open hit%s)" % (len(row_hits), "" if len(row_hits) == 1 else "s")
        five_status[rid] = status
        rows.append((rid, rule, manual, evidence, port, card, method, status))
        for hit in row_hits:
            assignment[(hit["file"], hit["line"])] = rid

    n = 5
    next_status = {}
    for rid, rule, manual, evidence, port, card, method, ruling, detail in NEXT_FIVE:
        row_hits = next_five[rid]
        if ruling == "RETIRED":
            status = "SETTLED (label RETIRED)"
        elif ruling == "VERIFIED":
            status = "SETTLED (VERIFIED)"
        else:
            status = "OPEN: needs DOSBox"
        if row_hits:
            status += " (%d open hit%s)" % (len(row_hits), "" if len(row_hits) == 1 else "s")
        next_status[rid] = status
        rows.append((rid, rule, manual, evidence, port, card, method, status))
        for hit in row_hits:
            assignment[(hit["file"], hit["line"])] = rid

    # The generated rows start after both hand-written banks, so R-06..R-10 keep their ids.
    n = len(FIVE) + len(NEXT_FIVE)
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
                     card_of(blob), method_of(blob),
                     "SETTLED (label RETIRED)" if retired else "OPEN"))
        for hit in group:
            assignment[(hit["file"], hit["line"])] = rid

    unassigned = [h for h in hits if (h["file"], h["line"]) not in assignment]
    if unassigned:
        sys.stderr.write("PB719_LEDGER FAIL - %d unassigned hit(s)\n" % len(unassigned))
        return 1

    methods = {}
    for row in rows:
        methods[row[6]] = methods.get(row[6], 0) + 1
    counts = {}
    for row in rows:
        counts[row[7].split(" ")[0]] = counts.get(row[7].split(" ")[0], 0) + 1

    lines = []
    lines.append("# UNVERIFIED ledger (PB-719)\n")
    lines.append("Every `UNVERIFIED` / `PORT DECISION` hit in `docs/re/**/*.md`, `web/server/**` and\n"
                 "`web/test/**` is either a row below or listed in the hit map against its row. Generated\n"
                 "by `tools/pb719-ledger.py`; the script refuses to write while a hit is unassigned.\n")
    lines.append("**%d hits -> %d rows.** The five rules PB-719 names are R-01..R-05.\n" % (len(hits), len(rows)))
    lines.append("| id | rule | manual | Ghidra / DS | port value | last card | method | status |")
    lines.append("|---|---|---|---|---|---|---|---|")
    for rid, rule, manual, evidence, port, card, method, status in rows:
        lines.append("| %s | %s | %s | %s | %s | %s | %s | %s |" %
                     (rid, rule, manual, evidence.replace("|", "/"), port.replace("|", "/"), card, method,
                      status))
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
    lines.append("## The five PB-719 rules, ruled (PB-728)\n")
    for rid, rule, manual, evidence, port, card, method, ruling, detail in FIVE:
        lines.append("### %s - %s\n" % (rid, rule))
        lines.append("- **status**: %s" % five_status[rid])
        lines.append("- **method**: %s" % method)
        lines.append("- **evidence**: %s" % evidence.replace("|", "/"))
        lines.append("- **ruling**: %s\n" % detail.replace("|", "/"))
    lines.append("R-03 and R-05 close on the decompiled lines named above (md5 547f99f9); R-01's\n"
                 "old span folded the seed and the scan into one function and is corrected here;\n"
                 "R-04's timing is the exe's 3-bit pass counter, not a clock, so it needs no DOSBox\n"
                 "leg; R-02 is the one row that still needs the runtime cadence measurement, and its\n"
                 "exact experiment is written above.")
    lines.append("")
    lines.append("## The next five rows, ruled (PB-731)\n")
    for rid, rule, manual, evidence, port, card, method, ruling, detail in NEXT_FIVE:
        lines.append("### %s - %s\n" % (rid, rule))
        lines.append("- **status**: %s" % next_status[rid])
        lines.append("- **method**: %s" % method)
        lines.append("- **evidence**: %s" % evidence.replace("|", "/"))
        lines.append("- **ruling**: %s\n" % detail.replace("|", "/"))
    lines.append("All five close on the bytes; none of them needs a DOSBox leg. R-06's hit was a\n"
                 "preamble sentence rather than a claim, so its label is RETIRED while the defence it\n"
                 "names is settled at the three routines above. R-10's id-to-entry step is the one\n"
                 "measured (not code-read) link in the chain, and it is byte-pinned by\n"
                 "web/test/nodes/pb503_sitenames.mjs; web/test/nodes/pb731_ledger_rows.mjs grades the\n"
                 "five rulings and reds if any of them reopens.")
    (root / "docs" / "re" / "UNVERIFIED_LEDGER.md").write_text("\n".join(lines) + "\n")

    print("PB719_LEDGER OK - %d hits, %d rows, 0 unassigned" % (len(hits), len(rows)))
    print("methods: " + ", ".join("%s=%d" % (k, v) for k, v in sorted(methods.items())))
    print("five: " + " ".join("%s=%d" % (rid, len(five[rid])) for rid, *_ in FIVE))
    print("row status: " + ", ".join("%s=%d" % (k, v) for k, v in sorted(counts.items())))
    print("the five: " + "; ".join("%s %s" % (rid, five_status[rid]) for rid, *_ in FIVE))
    print("next five: " + "; ".join("%s %s" % (rid, next_status[rid]) for rid, *_ in NEXT_FIVE))
    skipped = [h for h in hits if out_of_bank(h)]
    print("not in a bank: %d (%s)" % (len(skipped), "; ".join(
        "%s:%d" % (h["file"], h["line"]) for h in skipped)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
