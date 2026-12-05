# PB-598 — the air-mission open questions, answered from the objects

Base `fe2010b` (PB-607, the tip of the unshipped stack), branch `pb598-air-missions`. Source of every
claim: `modern/docs/ghidra/export/decompiled.c` (line numbers below) and
`modern/extracted/exe/CHQ_unpacked.EXE` (file offsets below; DS-relative offset + **0x328b0** = file
offset, derived from the era-table read in PB-597). Manual quotes are from `Manual.pdf` p.24-25.

One confirmed deviation fell out of (c)/(a) and is fixed in this commit: **a dogfight charges the
interceptor 4 rounds where the exe charges 8** (two `FUN_1c0d_0cb4(plane, 4)` calls on the same
plane). Pin `web/test/nodes/pb598_dogfight_cost.mjs`, battery
`web/test/mutants/pb598_dogfight_cost_mutants.py` (2/2 red as required).

## (a) Interception and the failure odds (manual p.25)

**Answered. Function `FUN_1ac5_0dbe @ 1ac5:0dbe`, `8679-8826`. No port change.**

- `local_e = 0x65` (`:8735`), then `FUN_1ac5_1206 @ 1ac5:1206` (`8863-8905`) lowers it to the
  nearest eligible enemy aircraft's squared distance (`:8736`).
- `local_a = 0x3c + (7 < nibble) * 10 - (local_e >> 1)` (`:8737`). The fail test is
  `100 - local_a < roll` (`:8744`) against `0x1488`, one uniform 0..99 roll; the compare is strict, so
  **the chance is `local_a - 1` percent, not `local_a`**.
- Both rolls are drawn at launch by `FUN_15f4_0598 @ 15f4:0598` (`4610-4637`, stores two uniform
  0..99 values at `0x1488` and `0x148a`), so the second roll is paid for whether or not it is read.
- Literals: no interceptor -> `local_e` stays 101 -> `local_a` 10 -> **9%** failure. At the range edge
  (`local_e` 100) it is also 10 -> 9%, so the distance term is continuous at the boundary. A target
  that is a cruiser or carrier adds 10 -> **19-20%**. Each 2 cells closer subtracts 1 point
  (`local_e >> 1`).
- `local_e < 9` (`:8741`) takes the dogfight instead of the percentage (`FUN_1ac5_1156`, below).

Port: `web/server/air.mjs:737-739` (local_e/local_a), `:782-789` (the strict test and the /3 split),
`config/game.json:591-597` (`basePercent` 60, `typeNibbleBonus` 10, `rangeStart` 101,
`dogfightBelow` 9). Pinned by `web/test/nodes/pb468_air_fail.mjs` (a)/(e).
Manual p.25's "all air missions except transfer have a chance of failure ... increased when attacking
enemy cruisers or carriers" is the code's +10, and "increased the closer the mission is carried out to
an enemy air unit" is the `>> 1` term.

## (b) "Ten spaces" (p.25) vs "the code's `dist2 <= 25`"

**The card's `dist2 <= 25` is a misreading. The exe's radius is `dist^2 < 101` = ten spaces, exactly
the manual. No port change.**

- The scan starts at `local_e = 0x65` (101) and keeps a candidate only when `local_8 < local_4`
  (`:8886`, strict). So `dist^2` 100 (ten cells, Euclidean) qualifies and 101 does not. Manual p.25:
  "within ten spaces of an enemy air unit ... intercepted" — the same number.
- `0x19` (25) is not a radius anywhere in this path. It appears twice, both as a comparison:
  - `:8877` `bVar1 = 0x19 < *param_4` — a **mode switch** on the caller's seed. From `:8736` the seed
    is 101, so it is true: inactive aircraft get their distance **doubled** (`:8883-8885`, ready bit 8
    clear) and the found minimum is written back (`:8893-8894`).
  - `:8838` `local_4 = 0x19` — the **unready dogfight edge** (row c), not a range.
- The switch is real and has a second caller: `FUN_107e_22ee` (`:2163`) and `FUN_1ac5_0afc` (`:8603`)
  both seed 0x65, but `FUN_1cdd_0008` seeds `0x11` = 17 (`:9855`), so `bVar1` is false there and the
  `else` arm at `:8896-8902` **rejects** an inactive candidate (`FUN_259b_0e1e`, return `0xff`)
  instead of doubling it. Same routine, two search policies, both keyed on 0x19.

Port: `web/server/air.mjs:666-690` (`nearestInterceptor`, `rangeStart` 101, strict `<`), `:737`.
Pinned by `pb468_air_fail` (b) (dist^2 100 in, 101 out).

## (c) "Unready" vs "shot down" after a failed mission

**Answered. `FUN_1ac5_0dbe` `8711-8773` and `FUN_1ac5_1156 @ 1ac5:1156` `8830-8859`. One deviation
fixed (below).**

- Every mission charges the attacker **8 rounds at launch, before the roll**: `:8714-8715` sets its
  status bit and calls `FUN_1c0d_0cb4(plane, 8)`. Manual p.24: "inactive for eight rounds after the
  mission is completed." A failed or aborted mission pays it just the same.
- The plain failure (`100 - local_a < roll`, `:8744-8763`) splits in two:
  `shot = local_a / 3` (unsigned), and the failing roll in `100 - shot <= roll` is a **shoot-down**
  (`local_10 = 2`); the roll's parity picks the victim — even, or no interceptor at all, destroys the
  **attacker** (message `0xf`, `:8748-8759`), odd destroys the **interceptor** (`0xe`, `:8754-8758`).
  Every other failing roll is an **abort** (`local_10 = 1`): both aircraft fly home, `:8765-8769`
  prints message `0x14`, and no ground damage lands. That is p.25's "might become unready, or it might
  be shot down" — abort vs destroyed, not two flavours of unready.
- An **unready interceptor** is "less likely to intercept" (p.25) by two mechanisms, both measured:
  its distance is doubled in the search (`:8883-8885`), and if it still reaches the mission the
  dogfight's edge is `0x19` instead of 0 (`:8838-8841`) — the low 25 rolls are a **no-engagement**
  band (`:8845-8847`), so its 50% "return 0" is 25 no-engagement + 25 interceptor-lost.
- The dogfight bands, read out of the branch itself: edge 0 -> 50 both-fly / 25 interceptor-lost / 25
  attacker-lost; edge 25 -> 25 no-engagement / 40 both-fly / 25 interceptor-lost / 10 attacker-lost.
  **Every dogfight in the mission path runs the edge-25 bands**, because the `:8739` scramble already
  cleared the ready bit (`FUN_1c0d_0cb4` `:9561`) before `FUN_1ac5_1156` reads it at `:8839`; the
  edge-0 band is reachable only from `FUN_1ac5_0afc` (`:8603`), which calls the same dogfight with no
  scramble write. p.25's "the resulting dogfights are always an even battle" is therefore
  **MANUAL-CONTRADICTED in the one case a mission can produce** (25/40/25/10 is not even) — a noted
  deviation, not ported.

Port: `web/server/air.mjs:713-721` (the four outcomes and the edge), `:755-792` (the branch, the
parity victim, the abort), `:991` (the launch's 8), `config/game.json` `air.strikeRounds` 8 and
`air.patrolRounds` 4. Pinned by `pb468_air_fail` (d) (both band tables, all four outcomes) and
`pb576_scramble`.

## (d) The `0x1a01` table and the `0x906` nibble vs cruiser/carrier

**Answered. `FUN_1ac5_008e @ 1ac5:008e` `8183`, `FUN_1ac5_0dbe` `8722-8737`. No port change.**

- The kind lives in the piece's `0x906` low nibble and is written at purchase from a **purchase-kind
  table**: `*(byte *)(iVar6 + 0x906) = *(byte *)(uVar4 + 0x2e22) | side bits` (`:8183`, kinds 0..4).
  File bytes read this turn at `0x328b0 + 0x2e22` = **`01 02 07 08 09`** — infantry, tank, submarine,
  cruiser, carrier.
- The `+10` reads that byte back directly (`*(byte *)(local_6 + 0x906) & 0xf`, `:8733`) and tests
  `7 < nibble` (`:8737`), so **cruisers (8) and carriers (9) are the only two kinds that raise the
  odds**, which is p.25's "increased when attacking enemy cruisers or carriers". The nibble is the
  **target's**, which is what "attacking" means.
- `0x1a01` is a **different, kind-indexed table**: file bytes at `0x328b0 + 0x1a01` =
  **`00 01 02 01 02 01 02 03 04 05`** — a kind -> generic **class** map (nibble 1..2 -> class 1..2,
  7 -> 3, 8 -> 4, 9 -> 5). It is read as a class key by movement/transport code, never by the odds:
  `FUN_107e_2cbe` (`:2615`, `local_6 = *(byte *)(kind + 0x1a01) - 1` passed to
  `calculate_movement_cost`), `FUN_107e_0fa4` (`:1533`, `== 1`), `FUN_2dfc_12ec` (`:25637`,
  `== param_2 + 1`), and the round-trip in `FUN_1ac5_12da @ 1ac5:12da` `:8952-8957`
  (`0x906 = 0x2e21[0x1a01[nibble]]`, the kind->class->kind rewrite used when a piece's kind is
  re-derived). `0x2e21` is the inverse table: file `0x328b0 + 0x2e21` =
  `00 01 02 07 08 09` (class -> nibble).
- So the answer to "0x1a01 table vs the 0x906 nibble": the odds use `0x906 & 0xf`; `0x1a01` is the
  kind->class bridge used elsewhere and must not be read as a kind->nibble map. This confirms PB-470's
  wording (0x1a01 is not the source of the bonus) and supplies the bytes for both tables.

Port: `web/server/air.mjs:608-618` (`typeNibbleOf`), `:802-812` (`missionTargetKind` supplies the
target's kind), `config/game.json` `air.intercept.typeNibble`
(`{infantry:1, tank:2, submarine:7, cruiser:8, carrier:9}`). Pinned by `pb468_air_fail` (c)
(nibble 7 adds 0, 8 adds 10, 9 adds 10).

**Latent hazard, no bite today (recorded, not fixed):** for a **site** target the exe sets
`bVar5 = 0` (`:8723`), so a bombing run never gets the +10, while the port passes the site's kind
through the same map. No site kind name occurs in the nibble map (its keys are the five unit kinds),
so the read is 0 for every site the loader builds; it would only bite if a site kind were ever named
`cruiser`/`carrier`. A pin asserting "a bombing run at a city kind gets no bonus" is worth adding when
something opens `missionTargetKind` for another reason.

## The confirmed deviation: a dogfight charges the interceptor twice

**Fixed in this commit — `web/server/air.mjs`, the dogfight branch.**

- `FUN_1ac5_0dbe` writes 4 rounds to the plane the search found: `FUN_1c0d_0cb4(uVar7, 4)` at
  `:8739`, before the dogfight branch (`:8741`).
- `FUN_1ac5_1156` then writes **4 more on the same plane as its first act**:
  `FUN_1c0d_0cb4(param_2, 4)` at `:8844`, before it reads the second roll (`:8845`). `param_2` is the
  same slot `uVar7` the caller passed (`:8742`).
- `FUN_1c0d_0cb4 @ 1c0d:0cb4` (`9548-9566`) **adds** to the low nibble of `0x13a0` and clamps it at
  `0xF`, and clears the ready bit — so the two calls compose to `min(15, owed + 8)`: **8 after
  starting ready, owed + 8 capped at 15 after starting away.**
- The port paid only the `:8739` write (`scrambleAircraft` at `:736`), so a dogfight cost the
  interceptor **4** where the exe charges **8**. The distant scramble (local_e >= 9) is 4 in both,
  and that is the case p.24's "inactive for only four rounds" describes — the close dogfight's 8 is
  the code's MANUAL-CONTRADICTED value.

Fix + proof:
- `web/server/air.mjs:755-768` — a second `scrambleAircraft(intercept.piece, round, SCRAMBLE_ROUNDS)`
  inside the `localE < cfg.dogfightBelow` branch, with the citation.
- `web/test/nodes/pb598_dogfight_cost.mjs` — 6 arms. (a) control first: a dist^2 100 scramble is 4;
  (b) a ready plane that reaches the mission owes 8 on both the no-engagement and both-fly rolls, and
  the interceptor-lost branch destroys it instead; (c) owed 3 -> 11; (d) owed 10 -> 15 (the clamp);
  (e) through `sendMission`, the attacker owes 8 and not 16 while the interceptor owes its own 8;
  (f) no interceptor -> nobody touched.
- red at the parent: `fe2010b` + the pin, `ONE_CTX_FAIL ... (b) a dogfight costs the exe's SECOND 4
  on top of the scramble's 4: 4 !== 8`, rc 1 (`notes/pb598/red-parent.log` in the agent notes dir).
- mutants 2/2 red as required: `M-1-dogfight-write-off` (the second write off -> arm b),
  `M-2-dogfight-paid-at-range` (the first write pays 8 -> the control arm a). The second is the
  control mutant: it proves the 8 is a dogfight cost and not a stale "scrambles cost 8" rule.

## UNVERIFIED / not claimed

- Whether the exe's `0x906` for an **aircraft** target (kind 5 never writes it, `:8190-8198`) holds a
  stale byte from the slot's previous occupant: the port answers 0 for `aircraft`, which is the only
  sane reading, and no live effect is claimed either way.
- The exact live frequency of the dogfight's second 4 (it needs `local_e < 9`, i.e. within ~3 cells,
  plus a mission inside the restricted radius) — the node pin grades the rule, not a live rate.
