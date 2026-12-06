# PB-617 — the measured 36-point row is kind 6 (tank in a transport), not a carrier

Read 2026-12-05 against `config/game.json` `measured.cellsPerRoundByKind`, PB-609's nibble map
(`notes/pb609-kind-map.md`), and the T-008 water-run logs in `notes/t008/`. Branch
`pb617-kind6-label` off `origin/web` `74a2186` (the served tip). Docs + test only; no product byte.

## 1. Which record the harness measured, and what it read

The water run is `notes/t008/s2_points.py <pid> 35 <speed> ...`; it takes the unit index as an
argument. Its logs all name the record and the nibble it read at the start of the leg:

```
notes/t008/s2_unit35_k6_s1.txt:1  kind 6 idx 35 speed 1 (221,74)->(231,74) terr 0
notes/t008/s2_unit35_k6_s3.txt:1  kind 6 idx 35 speed 3 (211,74)->(221,74) terr 0
notes/t008/s2_unit35_k6_s6.txt:1  kind 6 idx 35 speed 6 (221,74)->(231,74) terr 0
```

The full-round runs behind the 1.64-1.81 cells/pass band are `notes/t008/carrier2-s1.log`,
`carrier2-s3.log` and `carrier2-s6.log`, and their first lines are the same
`kind 6 idx 35 speed N ...` shape (e.g. `carrier2-s1.log:1` starts at `(92,135)`, 19 cells,
11 wraps, 129.2 s). So the record measured was **idx 35**, and its nibble was **6** at run time.

MOVEMENT.md already recorded the instability: "idx 35 was 6 (carrier) and now reads 2"
(`docs/re/MOVEMENT.md:454`, Q35 in `notes/t008/room-post-t008-rulings.txt`). Nothing in the
harness wrote that byte. The label therefore rests on the nibble observed during the run, not on
a stable unit identity.

## 2. Why the name was wrong

PB-609 pinned the nibble map from `DS:0x1a01` / `DS:0x2e21` / `DS:0x2e22` and the boarding
transform in `FUN_16ee_0008` (`:5273-5280` +4 on water, `:5305-5308` -4 on land):

| nibble | unit | `byte[0x19a6]` |
|---|---|---|
| 5 | infantry in a transport | 36 |
| **6** | **tank in a transport** | **36** |
| 7 | submarine | 40 |
| 8 | cruiser | 40 |
| **9** | **carrier** | **40** |

So the row measured at idx 35 is the 36-point cargo kind, not the 40-point carrier. The arithmetic
agrees: 36/20 = 1.8, and the measured band is 1.64-1.81; a carrier's predicted rate is 2.0 and has
no run. Calling kind 6 a carrier also contradicted the combat config, where
`combat.transportDamageKindByCargo` already maps `tank -> 6` and `damageMatrix.kinds[9]` is
`carrier`.

## 3. What changed

- `config/game.json`: `kindName` on every row 0-9, from the PB-609 map. Row 6 is
  `"tank in a transport"`; row 9 is `"carrier"` and keeps its `PREDICTED` status with no
  `evidenceRef`. Row 6's `evidenceRef` is renamed to
  `docs/re/MOVEMENT.md 'Measured, open water - kind 6 tank cargo (unit 35)'`.
- `docs/re/MOVEMENT.md`: the 0x19a6 table now uses the PB-609 names (it had kind 3 as a transport,
  5 as a warship, 7-9 as aircraft); the water-run heading, the two summary tables and the Q35
  parenthetical read "kind 6 cargo / tank in a transport" instead of "carrier"; the q33 crossing
  section compares against the "36-point kind's 1.64-1.81", not the carrier's.
- `web/test/nodes/pb617_kind6_label.mjs`: pins all ten `kindName`s against the map, row 6's
  allowance/status/band and its non-carrier evidence name, row 9's allowance/status/no-evidence,
  and the same map in `damageMatrix.kinds` + `transportDamageKindByCargo`.

## 4. What this does not settle

- Q35 stays open: the byte is not a stable identity across rounds (idx 35 read 2 afterwards).
  This card fixes the label of what was measured, not the instability's cause.
- The carrier has no measured run. Its 2.0 steps/pass remains PREDICTED from the 40-point byte.
- No runtime number changed: `move.cellsPerRound` is still the server's table, and this row is
  measurement metadata.
