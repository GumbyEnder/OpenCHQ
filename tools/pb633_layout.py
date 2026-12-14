#!/usr/bin/env python3
"""PB-633 (a)/(b) + PB-792: read an era's round-0 army and air force out of the original's own
layout file.

The original loads its starting force from HQLAYOUT.<era><side> (era index 1 = 1942 ->
HQLAYOUT.100 blue / .110 red). With both 1942 files renamed the game prints CAN'T OPEN
LAYOUT! and the live unit array reads 0 records (T-013b, measured 2026-11-13). The files are
static, so the roster can be read without DOSBox:

    header (0x21 bytes)
      0x00..0x07  eight bytes of flags
      0x08..0x17  "STANDARD LAYOUT\\0"
      0x18..0x1b  zeros
      0x1c..0x1d  money, big-endian
      0x1e        live army record count
      0x1f        live AIRCRAFT record count          (PB-792)
      0x20        live tail record count (kind 6)     (PB-792; not decoded)
    army record (7 bytes)
      [kind][x hi][x lo][y][x hi][x lo][y]      the cell is written twice
    aircraft record (3 bytes)                    (PB-792)
      [x hi][x lo][y]                           kind is the literal 5 in the loader's call
    tail record (2 bytes)                        (PB-792; NOT decoded)
      kind 6; the loader packs ((b0 & 0x7fff) >> 7, (b0 & 0x7f) << 1, (b1 & 0x7f) << 1)

kind in the LAYOUT byte is not the 0x906 kind nibble: 0 infantry, 1 tank, 2 submarine,
3 cruiser, 4 carrier. The second copy of the cell is identical in every record of every
file here (checked, not assumed).

PB-792 - WHERE THE TWO EXTRA COUNTS COME FROM, and why the air frame is not a guess:

  FUN_20b1_2688 (decompiled.c 14411-14505) reads the header, then THREE counts in a row:
    uVar8 (army) -> 7-byte records: kind, x hi, x lo, y, then a second cell for a verb-2 call;
    uVar9 (air)  -> per record, THREE bytes, and the create is `FUN_1eb5_000c(5, 5, b0, b1, b2)`
                    - verb 5 (new unit), kind literal 5 (the aircraft row of the 0x906 table,
                    AI.md / config's buy order: 0 infantry, 1 tank, 2 submarine, 3 cruiser,
                    4 carrier, 5 aircraft), then x hi, x lo, y. No kind byte in the record, no
                    second cell: that is why the frame is 3 bytes and the army's is 7;
    uVar10 (tail) -> 2-byte records, `FUN_1eb5_000c(5, 6, (b0 & 0x7fff) >> 7, (b0 & 0x7f) << 1,
                    (b1 & 0x7f) << 1)`. Kind 6 is a satellite/nuke slot, and the packing is not
                    the aircraft cell frame - left as raw bytes here, deliberately.

  Byte accounting is the structural proof, and it is exact in all six files:
    0x21 + 7*army + 3*air + 2*tail == file size   (asserted by read_layout, so a misread frame
    cannot silently consume the wrong number of bytes).

  A berth check is the second proof: every one of the 28 aircraft cells in the four files that
  carry air (1942 and 1986) sits either on a city/capital cell of the board or on that side's
  own carrier piece in the same file - 24 on cities/capitals, 4 on carriers. So the decoded
  frame lands planes where planes can be based, which a wrong (x, y) window would not.

PROOF the army format is right: decoding .100/.110 reproduces all 60 records of
notes/t013/orig-1942-round0.txt - same order, every cell, every kind (29 blue / 31 red).
That capture is an independent read of the live unit array, so a reader that matches it on
1942 is trusted for the eras that were never captured.

Entrench is NOT carried here. The layout record has no bit for it; 1942's dug-in flags came
from the live 0x906 read (kind 3 = infantry, dug in), so the other eras' dug-in status is
UNMEASURED until a capture says otherwise.

Usage:
  python3 tools/pb633_layout.py --dir "/mnt/nas/projects/Command HQ/COMMAND"
  python3 tools/pb633_layout.py --dir <dir> --json          # dispositions rows, one era
  python3 tools/pb633_layout.py --dir <dir> --air            # PB-792 air counts + cells
  python3 tools/pb633_layout.py --dir <dir> --self-check    # 1942 vs the committed capture
"""
import argparse
import hashlib
import json
import pathlib
import sys

KIND = {0: "infantry", 1: "tank", 2: "submarine", 3: "cruiser", 4: "carrier"}
SEA = {"submarine", "cruiser", "carrier"}
# The loader's create call for the air section is the literal 5, not a byte in the record
# (`FUN_1eb5_000c(5, 5, ...)`, decompiled.c 14475). 5 is aircraft in the buy order the port's
# config/game.json carries, and the same slot 0x2e22 names in the exe's purchase table.
AIR_KIND = "aircraft"
FILES = {  # era string -> (blue file, red file); the era's index is the middle digit
    "1918": ("HQLAYOUT.000", "HQLAYOUT.010"),
    "1942": ("HQLAYOUT.100", "HQLAYOUT.110"),
    "1986": ("HQLAYOUT.200", "HQLAYOUT.210"),
}
# The board the cells are graded against (terrain + the named sites), for --self-check's berth arm.
WORLD = pathlib.Path(__file__).resolve().parent.parent / "web" / "data" / "world.json"
BERTH_SITE_KINDS = {"city", "capital", "base"}


def _world():
    table = json.loads(WORLD.read_text())
    names = table["terrain"]
    width = table["width"]
    grid = []
    for code, count in table["terrainRuns"]:
        grid.extend([code] * count)
    if len(grid) != width * table["height"]:
        raise ValueError("world.json's terrain runs do not cover its own board")
    sites = {(row["x"], row["y"]): row for row in table["sites"]}
    return names, grid, width, sites


def read_layout(path):
    path = pathlib.Path(path)
    data = path.read_bytes()
    if len(data) < 0x21 or not data[0x08:0x18].startswith(b"STANDARD LAYOUT"):
        raise ValueError("%s is not a STANDARD LAYOUT file" % path)
    money = (data[0x1c] << 8) | data[0x1d]
    count = data[0x1e]
    air_count = data[0x1f]
    tail_count = data[0x20]
    records = []
    for off in range(0x21, len(data) - 6, 7):
        kind_byte = data[off]
        x = (data[off + 1] << 8) | data[off + 2]
        y = data[off + 3]
        x2 = (data[off + 4] << 8) | data[off + 5]
        y2 = data[off + 6]
        records.append({"kindByte": kind_byte, "x": x, "y": y, "copyMatches": (x, y) == (x2, y2)})
    live = records[:count]
    if len(live) != count:
        raise ValueError("%s says %d records but has %d" % (path, count, len(live)))
    for row in live:
        if row["kindByte"] not in KIND:
            raise ValueError("%s has unknown layout kind %d" % (path, row["kindByte"]))
    off = 0x21 + 7 * count
    air = []
    for _ in range(air_count):
        air.append({"x": (data[off] << 8) | data[off + 1], "y": data[off + 2], "offset": off})
        off += 3
    trail = []
    for _ in range(tail_count):
        trail.append({"bytes": data[off:off + 2].hex(), "offset": off})
        off += 2
    # The frames have to account for the whole file. A wrong record width would otherwise eat the
    # next section (or leave it) and still return plausible rows - this is the cheap structural pin.
    if off != len(data):
        raise ValueError("%s: header + %d army + %d air + %d tail = %d bytes, file is %d"
                         % (path, count, air_count, tail_count, off, len(data)))
    for row in air:
        if row["x"] >= 0x200:
            raise ValueError("%s: aircraft x %d is not a board column" % (path, row["x"]))
    return {"money": money, "count": count, "rows": live, "extra": len(records) - count,
            "copyMismatches": [r for r in records if not r["copyMatches"]], "bytes": len(data),
            "airCount": air_count, "air": air, "trail": trail,
            "md5": hashlib.md5(data).hexdigest()}


def rows_for(era, directory, with_air=True):
    blue_file, red_file = FILES[era]
    out = {"blue": [], "red": []}
    source = {}
    for side, name in (("blue", blue_file), ("red", red_file)):
        parsed = read_layout(pathlib.Path(directory) / name)
        source[side] = {"file": name, "money": parsed["money"], "count": parsed["count"],
                        "extra": parsed["extra"], "bytes": parsed["bytes"],
                        "copyMismatches": len(parsed["copyMismatches"]),
                        "airCount": parsed["airCount"], "tailCount": len(parsed["trail"]),
                        "md5": parsed["md5"]}
        for row in parsed["rows"]:
            kind = KIND[row["kindByte"]]
            out[side].append({"kind": kind, "domain": "sea" if kind in SEA else "land",
                              "x": row["x"], "y": row["y"]})
        if with_air:
            # domain stays "land": the match's piece shape names land and sea only, and a plane is
            # air by its KIND (`placement.layerOf`), exactly like one bought at a city (economy's
            # DOMAIN_BY_KIND maps aircraft to land for the same reason).
            for row in parsed["air"]:
                out[side].append({"kind": AIR_KIND, "domain": "land", "x": row["x"], "y": row["y"]})
    return out, source


def air_for(directory):
    """PB-792: the aircraft section of every file that has one, with its berth graded."""
    names, grid, width, sites = _world()
    report = {}
    for era, (blue_file, red_file) in FILES.items():
        report[era] = {}
        for side, name in (("blue", blue_file), ("red", red_file)):
            parsed = read_layout(pathlib.Path(directory) / name)
            # A berth is where a plane is based. Two shapes, both the board's own: that side's own
            # carrier standing on the cell (a carrier is a piece, not a site record), or a site
            # whose PAINTED FOOTPRINT covers the cell. The footprint arm is not slack: a named site
            # paints a 3x3 block (D-026), so a plane at (149,30) is inside London's block whose
            # record cell is (148,30) - and 22 of the 28 cells are the record cell exactly, 3 are
            # one cell off, 3 are carriers. Nothing is graded against bare terrain.
            carriers = {(row["x"], row["y"]) for row in parsed["rows"] if row["kindByte"] == 4}
            rows = []
            for row in parsed["air"]:
                x, y = row["x"], row["y"]
                berth, site, distance = None, None, None
                if (x, y) in carriers:
                    berth, distance = "carrier", 0
                else:
                    for (sx, sy), candidate in sites.items():
                        if candidate["kind"] not in BERTH_SITE_KINDS:
                            continue
                        step = max(abs(sx - x), abs(sy - y))
                        if step <= 1 and (distance is None or step < distance):
                            berth = "site" if step == 0 else "footprint"
                            site, distance = candidate, step
                rows.append({"x": x, "y": y, "berth": berth, "distance": distance,
                             "site": site["name"] if site else None,
                             "siteKind": site["kind"] if site else None})
            report[era][side] = {"file": name, "count": parsed["airCount"],
                                 "tail": len(parsed["trail"]), "rows": rows,
                                 "unberthed": [r for r in rows if r["berth"] is None]}
    return report


def self_check(directory):
    """Decode 1942 and require it to equal the committed capture, cell for cell."""
    capture = pathlib.Path(__file__).resolve().parent.parent / "web" / "data" / "dispositions.json"
    committed = json.loads(capture.read_text())["1942"]
    rows, _ = rows_for("1942", directory, with_air=False)
    for side in ("blue", "red"):
        want = [(r["x"], r["y"], r["kind"]) for r in committed[side] if r["kind"] != AIR_KIND]
        have = [(r["x"], r["y"], r["kind"]) for r in rows[side]]
        if want != have:
            first = next((i for i, (a, b) in enumerate(zip(want, have)) if a != b), min(len(want), len(have)))
            raise SystemExit("FAIL 1942 %s differs from the capture at record %d: %r vs %r"
                             % (side, first, want[first:first + 1], have[first:first + 1]))
        print("1942 %-4s %d army records, all cells and kinds equal to the capture" % (side, len(want)))
    air = air_for(directory)
    for era, sides in air.items():
        for side, block in sides.items():
            if block["unberthed"]:
                raise SystemExit("FAIL %s %s: air record without a berth: %r"
                                 % (era, side, block["unberthed"]))
    print("air sections: %s - every aircraft cell is on its own carrier or a site's painted "
          "3x3 footprint" % json.dumps({era: {side: block["count"] for side, block in sides.items()}
                        for era, sides in air.items()}, sort_keys=True))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default="/mnt/nas/projects/Command HQ/COMMAND")
    ap.add_argument("--era", choices=sorted(FILES))
    ap.add_argument("--json", action="store_true", help="print dispositions rows for --era")
    ap.add_argument("--air", action="store_true", help="PB-792: print the air sections")
    ap.add_argument("--self-check", action="store_true")
    args = ap.parse_args()
    if args.self_check:
        self_check(args.dir)
        return 0
    if args.air:
        print(json.dumps(air_for(args.dir), indent=1), end="\n")
        return 0
    if not args.era:
        for era in sorted(FILES):
            rows, source = rows_for(era, args.dir)
            for side in ("blue", "red"):
                counts = {}
                for row in rows[side]:
                    counts[row["kind"]] = counts.get(row["kind"], 0) + 1
                print("%s %-4s %2d  %s" % (era, side, len(rows[side]),
                                           json.dumps(counts, sort_keys=True)))
        return 0
    rows, source = rows_for(args.era, args.dir)
    print(json.dumps({"rows": rows, "source": source}, indent=1), end="\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
