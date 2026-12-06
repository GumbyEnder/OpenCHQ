#!/usr/bin/env python3
"""PB-633 (a)/(b): read an era's round-0 army out of the original's own layout file.

The original loads its starting force from HQLAYOUT.<era><side> (era index 1 = 1942 ->
HQLAYOUT.100 blue / .110 red). With both 1942 files renamed the game prints CAN'T OPEN
LAYOUT! and the live unit array reads 0 records (T-013b, measured 2026-11-13). The files are
static, so the roster can be read without DOSBox:

    header (0x21 bytes)
      0x00..0x07  eight bytes of flags
      0x08..0x17  "STANDARD LAYOUT\\0"
      0x18..0x1b  zeros
      0x1c..0x1d  money, big-endian
      0x1e        live record count
      0x1f..0x20  era/side tag
    record (7 bytes)
      [kind][x hi][x lo][y][x hi][x lo][y]      the cell is written twice

kind in the LAYOUT byte is not the 0x906 kind nibble: 0 infantry, 1 tank, 2 submarine,
3 cruiser, 4 carrier. The second copy of the cell is identical in every record of every
file here (checked, not assumed).

PROOF the format is right: decoding .100/.110 reproduces all 60 records of
notes/t013/orig-1942-round0.txt - same order, every cell, every kind (29 blue / 31 red).
That capture is an independent read of the live unit array, so a reader that matches it on
1942 is trusted for the eras that were never captured.

Entrench is NOT carried here. The layout record has no bit for it; 1942's dug-in flags came
from the live 0x906 read (kind 3 = infantry, dug in), so the other eras' dug-in status is
UNMEASURED until a capture says otherwise.

Usage:
  python3 tools/pb633_layout.py --dir "/mnt/nas/projects/Command HQ/COMMAND"
  python3 tools/pb633_layout.py --dir <dir> --json          # dispositions rows, one era
  python3 tools/pb633_layout.py --dir <dir> --self-check    # 1942 vs the committed capture
"""
import argparse
import json
import pathlib
import sys

KIND = {0: "infantry", 1: "tank", 2: "submarine", 3: "cruiser", 4: "carrier"}
SEA = {"submarine", "cruiser", "carrier"}
FILES = {  # era string -> (blue file, red file); the era's index is the middle digit
    "1918": ("HQLAYOUT.000", "HQLAYOUT.010"),
    "1942": ("HQLAYOUT.100", "HQLAYOUT.110"),
    "1986": ("HQLAYOUT.200", "HQLAYOUT.210"),
}


def read_layout(path):
    data = pathlib.Path(path).read_bytes()
    if len(data) < 0x21 or not data[0x08:0x18].startswith(b"STANDARD LAYOUT"):
        raise ValueError("%s is not a STANDARD LAYOUT file" % path)
    money = (data[0x1c] << 8) | data[0x1d]
    count = data[0x1e]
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
        raise ValueError("%s says %d records but holds %d" % (path, count, len(live)))
    for row in live:
        if row["kindByte"] not in KIND:
            raise ValueError("%s has unknown layout kind %d" % (path, row["kindByte"]))
    return {"money": money, "count": count, "rows": live, "extra": len(records) - count,
            "copyMismatches": [r for r in records if not r["copyMatches"]], "bytes": len(data)}


def rows_for(era, directory):
    blue_file, red_file = FILES[era]
    out = {"blue": [], "red": []}
    source = {}
    for side, name in (("blue", blue_file), ("red", red_file)):
        parsed = read_layout(pathlib.Path(directory) / name)
        source[side] = {"file": name, "money": parsed["money"], "count": parsed["count"],
                        "extra": parsed["extra"], "bytes": parsed["bytes"],
                        "copyMismatches": len(parsed["copyMismatches"])}
        for row in parsed["rows"]:
            kind = KIND[row["kindByte"]]
            out[side].append({"kind": kind, "domain": "sea" if kind in SEA else "land",
                              "x": row["x"], "y": row["y"]})
    return out, source


def self_check(directory):
    """Decode 1942 and require it to equal the committed capture, cell for cell."""
    capture = pathlib.Path(__file__).resolve().parent.parent / "web" / "data" / "dispositions.json"
    committed = json.loads(capture.read_text())[ "1942"]
    rows, _ = rows_for("1942", directory)
    for side in ("blue", "red"):
        want = [(r["x"], r["y"], r["kind"]) for r in committed[side]]
        have = [(r["x"], r["y"], r["kind"]) for r in rows[side]]
        if want != have:
            first = next((i for i, (a, b) in enumerate(zip(want, have)) if a != b), min(len(want), len(have)))
            raise SystemExit("FAIL 1942 %s differs from the capture at record %d: %r vs %r"
                             % (side, first, want[first:first + 1], have[first:first + 1]))
        print("1942 %-4s %d records, all cells and kinds equal to the capture" % (side, len(want)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default="/mnt/nas/projects/Command HQ/COMMAND")
    ap.add_argument("--era", choices=sorted(FILES))
    ap.add_argument("--json", action="store_true", help="print dispositions rows for --era")
    ap.add_argument("--self-check", action="store_true")
    args = ap.parse_args()
    if args.self_check:
        self_check(args.dir)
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
