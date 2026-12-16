# STRUCTS.md — Inferred Global Data Structures


> **Record (2026-11-11).** This is the canonical copy of STRUCTS.md, added to `docs/re/` by B-3b at
> commit `f0551df` on branch `b3b-capitals` (full sha in `git log docs/re/STRUCTS.md`). The `0x1102`
> owner row below is measured here: **owner = bits 7:6** (mask `0xC0`), **subtype = `&7`**, evidence
> `1c0d:000c`. The `0x906` unit-status row is measured, not tagged: the read sites settle it
> (`FUN_107e_0fa4` :1407/:1477/:1524, `FUN_15f4_0e7a` :5076-5086 writes and compares, purchase
> writer `FUN_1ac5_008e` :8183), and §19 records it as closed 2026-11-12 (T-008).
> The NAS extract-side working copy carries only a dated one-line pointer to this commit.

> **Confidence: LOW (names re-checked 2026-11-09).** The function names in this document came
> from a 2026-10-03 Ghidra pass that resolved addresses with `(segment << 4) | offset`. Above
> offset 15 that OR puts the name on a different function. The rename table has been re-applied
> with `(segment << 4) + offset`, so `docs/ghidra/export/functions.txt` is now right, but every
> claim below that depends on a name (what a function does, what calls what) is low confidence
> until it is re-read against the corrected export.

**Source:** `docs/ghidra/export/decompiled.c` (879 functions, 53 segments)
**Last analyzed:** 2026-10-02

---

## 1. Game State / Meta

| Offset | Size | Type | Name | Evidence |
|--------|------|------|------|----------|
| `0x19e` | 2 | `uint` | `era_index` | The **0-based era**, not a player count: 1918=0, 1942=1, 1986=2, 2023=3, ????=4 (`ERA_SETUP.md`; a live 1986 session read 2 — §3 note of 2026-12-02, and `FUN_1c0d_08e4`'s sight sweep is gated on `3 < 0x19e`, i.e. era 4 only, decompiled.c 9146). The read sites that settle it: `FUN_107e_3b5e` gates In/Out on `1 < *(uint *)0x19e` (3208), the sight byte `0xe488 = 0x19e != 4` (516), the free-era reserve pin is `0x19e < 2` (4699), the 1986/2023-era tails test `== 2 || == 3` (1207, 3287, 4752). **Corrected 2026-12-09 under PB-671 (PM 14615 (2))** — the old `player_count` name had no read site behind it; the adjacent word `0x1a0` is the one the AI pass is gated on (`1 < 0x1a0`, FUN_1000_01da:105). |
| `0x1a0` | 2 | `uint` | `player_flags` | FUN_1000_0000 — adjacent to `era_index` (`0x19e`); the AI pass is gated on `1 < 0x1a0` (`FUN_1000_01da:105`) |
| `0x1476` | 2 | `uint` | `current_year` | FUN_107e_3bd0 — checked against `0x1e` (30 turns = 1986→2023 era?) |
| `0x1478` | 2 | `int` | `film_mode` | FUN_107e_4616 — if non-zero, blocks normal unit commands; set during film replay |
| `0xe42e` | 2 | `uint` | `game_state` | FUN_1000_0000 — main loop state machine |
| `0xe476` | 2 | `uint` | `?` | FUN_1000_0000 — game state accessor |
| `0xe47e` | 2 | `uint` | `selected_site` | FUN_1000_0000 — currently selected city/site |
| `0xe488` | 1 | `char` | `?` | FUN_107e_3bd0 — checked for `'\0'` during AI turn |
| `0xe4bc` | 2 | `uint` | `?` | FUN_1000_0000 — game state |
| `0xe31a` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xe3e4` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xe7e6` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xe814` | 100 | `byte[]` | `site_flags` | FUN_1000_0000 — per-site flags (bit 0 = visible, bit 1 = selected, bit 2 = hostile) |
| `0xe934` | 1 | `byte` | `?` | FUN_107e_3bd0 — compared against percentage |
| `0xe942` | 2 | `uint` | `inverted_side` | FUN_1000_0000 — `c350 ^ 0xc0`; Blue=0x50→0x90, Red=0xc0→0x30 |
| `0xe94c` | 1 | `char` | `?` | FUN_107e_3bd0 — decremented counter, compared to `'\0'` |
| `0xea6e` | 100 | `char[]` | `site_hostility` | FUN_1000_0000 — per-site hostility/intensity value |
| `0xeff2` | 2 | `int` | `?` | FUN_107e_4616 — early return if non-zero |
| `0xeaf2` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xe298` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xe2ae` | 2 | `int` | `?` | FUN_107e_336a — left-shifted, used in combat modifier |
| `0xe7fb` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xe7fa` | 1 | `char` | `?` | FUN_107e_336a — set to 0, used as combat modifier |
| `0xe438` | 1 | `char` | `?` | FUN_107e_336a — checked for `'\0'` before AI turn |
| `0xe439` | ? | `byte[]` | `mission_list` | FUN_107e_314e — part of mission queue |
| `0xe2bc` | ? | `byte[]` | `?` | FUN_107e_4616 — compared against `e78c` |
| `0xe6da` | ? | `byte[]` | `?` | FUN_107e_4266 — used in combat calculation |
| `0xe78c` | ? | `byte[]` | `?` | FUN_107e_4266 — compared against `e2bc` |
| `0xe8de` | 100 | `byte[]` | `?` | FUN_107e_336a — per-site value, compared to 5 |

---

## 2. Side / Player

| Offset | Size | Type | Name | Evidence |
|--------|------|------|------|----------|
| `0xc350` | 2 | `uint` | `current_side` | FUN_1000_0000 — BLUE=0x50, RED=0xc0; flipped by `c350 ^ 0xc0` |
| `0xc345` | 1 | `byte` | `?` | FUN_1000_0000 |
| `0xc3b4` | 2 | `uint` | `?` | FUN_107e_4266 — compared against `0xf` |
| `0xc3b6` | 1 | `byte` | `?` | FUN_107e_3bd0 — part of percentage calculation |
| `0xc3b7` | 1 | `byte` | `?` | FUN_107e_3bd0 — part of percentage calculation |
| `0xc3b8` | 1 | `byte` | `?` | FUN_107e_3bd0 — compared against `c3b6+c3b7 / 5` |
| `0xc3ba` | 1 | `byte` | `?` | FUN_107e_3bd0 — compared against `c3b7*2/3` |
| `0xc3f0` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xdb02` | 2 | `int` | `?` | FUN_107e_3bd0 — checked `== 0` for multiplayer decision timing |
| `0xdb02` | 2 | `int` | `multiplayer_flag` | FUN_107e_3bd0 — if zero, AI decisions use different timing |
| `0x1446` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0x144a` | 2 | `uint` | `?` | FUN_107e_3b5e — used in multi-player AI scoring |
| `0x1452` | 2 | `uint` | `?` | FUN_107e_3b5e — used in multi-player AI scoring |
| `0x148e` | 2 | `uint` | `seat treasury (40-unit steps)` | The acting seat's cash, one 16-bit word per side (0x148e record 0, 0x1490 record 1); `decompiled.c:3264` divides by `0x28` for whole billions, `FUN_23aa_0cba` :17204-17215 is the only incremental writer. Money — **not** an income modifier and not turn pacing (PB-481, room 12124) |
| `0x1550` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0x157e` | 2 | `int` | `time_left` | Countdown in 1/64 s units: `0x1dde` (7646) is the panel's `2:00.0`, `0x4aab` (19115) the long round, `0xffff` = stopped. Measured 2026-11-12 (T-008, `docs/re/MOVEMENT.md`). The old `money` name was wrong — money lives elsewhere in the `0x148e` family. |
| `0x1986` | 2 | `uint` | `?` | FUN_107e_4616 — used as offset into site array |
| `0x1996` | 2 | `uint` | `?` | FUN_107e_4140 — used as offset into site array |
| `0x1156` | 2 | `uint` | `?` | FUN_107e_336a — multiplied by 2, capped at 0x41 |
| `0x2370` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0x2e16` | 10 | `byte[]` | `turn_budget_table` | FUN_107e_3bd0 — indexed by `local_6`; values compared against `uVar2 / 40` |
| `0x2bad` | ? | `uint` | `?` | FUN_1000_0000 |

---

## 3. World Map — Sites (Cities)

100 sites total. Each site is a 4-byte record accessed via index 0..99.

| Offset (base + index) | Size | Type | Name | Evidence |
|-----------------------|------|------|------|----------|
| `0xf5e` + `i*2` | 2 | `uint` | `site_coords` | FUN_1000_0000 — stored as `x*256+y` format |
| `0x1006` + `i` | 1 | `byte` | `site_type` | FUN_1000_0000 — terrain type (ocean, city, capital, oilfield, etc.) |
| `0x105a` + `i` | 1 | `byte` | `site_country` | `ERA_SETUP.md` §1 (loader `FUN_20b1_1290`): country id in bits 5:0; bits 7:6 mirror the `0x1102` owner bits. The nuke (`FUN_1eb5_0eae`) READs it at 12058 to pick the flash frame and writes `0x1102` only at 12057; the same function's city-switch sweep rewrites the owner bits and preserves the country id (`& 0x3f` at 12242, `(0x105a & 0x3f) \| local_10 ^ 0xc0` at 12250), and that sweep is guarded on `(0x1102 & 7) == 4`, so a levelled ruin is not in it. Country id therefore survives a strike (PB-571). |
| `0x1102` + `i` | 1 | `byte` | `site_active` | FUN_1000_0000 — **bits 7:6 = owner** (`0x40` BLUE / `0x80` RED / `0x00` neutral), **bits 2:0 = subtype** (1 and 2 are the two capital subtypes), bits 4:3 set on every active site at load (`|0x18`) |
| `0x10ae` + `i` | 1 | `char` | `site_readiness_countdown` (was `site_name_offset`) | PB-155 DOSBox read: `0` -> `15` on capture, decays 1 a round. Code: 9178 writes `0xf` (`FUN_1c0d_02ce`, the capture handler); 4856-4862 (`FUN_15f4_0664`) decrements once a round over 64 slots and fires at `0x14`/0; 8781 (`FUN_1ac5_0dbe`) adds 5; 12214/12245/12365/13858 clear it to 0; 25969-25987 (`FUN_2dfc_1874`) sums it and writes a per-site value back. Of the export's 30 `0x10ae` references, these 23 are site-array accesses (`i + 0x10ae`) and every one is a countdown read/write; the other 7 are `-0x10ae` 16-bit pointer arithmetic in FUN_298d_*/FUN_3711_*/FUN_39ca_0e44, a different construct. `FUN_1000_0000` (`main_game_loop`, lines 1-92) has no `0x10ae` reference, so the old `site_name_offset` name and its evidence are retired. **Where a site's name lives is settled and it is not this array (ledger R-10, PB-731):** the site table is four parallel arrays and the era file carries only `cbr_x`/`cbr_y`/`cbr_cn`, so the name is resolved by ID at print time from the 64-entry table at file `0x36cb0` — see `AI.md` §9.1. **What the value MEANS to the interface is SETTLED (PB-737, read on the bytes):** it is the site's readiness/busy countdown in rounds, and three consumers read it. The painter `FUN_2c85_1022` `:24259-24266` picks the site frame from it - `0` -> 10 (`0xa`, idle), `1..0x14` -> 14 (`0xe`, counting down), `>= 0x15` -> 12 (`0xc`, freshly seeded) - and `FUN_15f4_0664` `:4859-4864` repaints only when the decrement lands on `0x14` or `0`, which is exactly when that frame changes. The click router `FUN_2dfc_0d6e` `:25335` and `:25404` sends a NON-ZERO site to `FUN_259b_0e1e(readiness)` (`:19232-19246`: sets the `0xc340 = 1` dialog flag, opens the panel indexed by `readiness + round` and copies four bytes from `0xe347`) instead of the build path, so a counting site is the busy one. The AI reads it as a free/build gate: `FUN_107e_1612` `:1632` refuses a zero site as a march origin (`0x1a0 < 5 && 0x10ae != 0 && 0x1478 == 0`) and `:2246` / `:2381` build when `0x10ae < 10` and the seat's cash word is above 400. The distributor `FUN_2dfc_1874` `:25969-25987` re-spreads the side's readiness sum plus a price term over its sites within `dist < 0x191` and writes the average back, so the countdown is a per-side pool as well as a per-site timer. The port models no site-production queue yet, so this is a decoded interface row, not a ported one; `AI.md` §9.1 records the distributor. |
| `0xcae` + `i` | 1 | `byte` | `site_misc_flags` | FUN_107e_2ff4 — bit 2 = moving; FUN_107e_4616 — bit 2 set on move |
| `0xcb46` + `i` | 1 | `byte` | `site_region` / `site_link` | PB-816, read on the bytes: `FUN_107e_065c` (`107e:065c`, 14 of the export's 28 references) REWRITES the whole array every AI turn — clears 84 slots to `0xff` (`107e:068f`), sets `0xfe` (`:0756`), `0x54` (`:076b`, `:0a1d`), `0xfd` (`:0932`), `0xfe` (`:0a2c`) — and `FUN_107e_0b86` (`107e:0b86`, the three `-0x34ba` forms) stores a **site index** picked on the route matrix at `*(int *)0xc394` (stride `0x54`, byte `& 0x7f`). So `0..0x53` = link, `0x54` = one past the last slot, `0xfd`/`0xfe` = status marks, `0xff` = unset. The old "writer FUN_1000_0000 — which of 84 regions" attribution has no reference to this byte in the export, and 84 is the SITE-slot count; the region layer the port ships is read from `CBR-REGN.DTn`, not from here |
| `0xc46` + `i` | 1 | `byte` | `site_misc2` | FUN_107e_4616 — bit 6 checked for command eligibility |
| `0xe814` + `i` | 1 | `byte` | `site_flags` | FUN_107e_2ff4 — bit 0 = visible, bit 1 = selected, bit 2 = hostile |
| `0xea6e` + `i` | 1 | `char` | `site_hostility` | FUN_1000_0000 — hostility value for site |
| `0xe8de` + `i` | 1 | `byte` | `site_own_strength_near` | PB-816: our strength inside ten cells, in 25ths. Only two writers, both `FUN_107e_0fa4`: reset to 0 at `107e:0fc7` (mode 0) and `107e:116e` `ADD` of the record's strength `0x89e IDIV 0x19` (`107e:1142-1166`) for each own army record with dist² under `0x65` = 101 (`107e:114d`). 8-bit, no clamp. Readers: `:1387`, `1f38:2094`, `307a:2695`, `336a:2950`, `380e:3075`, `4266:3606` |
| `0xe6da` + `i` | 1 | `byte` | `site_enemy_strength_near` | PB-816: the same accumulate for enemy records — `107e:119d` (`ADD`, strength/25, dist² under 101). Read as "enemy weight near this site" by `resolve_combat` and the air filter (`1f38:2094`, `4266:3606`) |
| `0xe78c` + `i` | 1 | `byte` | `site_own_garrison` | PB-816: our strength/25 whose home site (`0xca78`+`i*2` low byte) IS this site — `107e:1188`, taken only when the record's home word equals the site index (`107e:1177-1180`). This is the byte the dead first limb tests at `13b0` |
| `0xe2bc` + `i` | 1 | `byte` | `site_enemy_garrison` | PB-816: the enemy twin of `0xe78c` — `107e:11b7`, same home-site test. Compared against `e78c[i]` in `FUN_107e_4266` |

**Correction, 2026-11-11 (`0x1102` owner field).** This row previously read "bit 7 = active, bits 6:5 = owner". Both halves were wrong, and the fix is measured, not inferred:
- The win check at `1c0d:000c` (71 bytes, file offset `0xF6DC`, called from the capture handler `1c0d:02ce` at `0x0564`/`0x05c2`) masks `0xc0` for owner and `&7` for subtype; a zero byte means "no site". It never tests bit 7.
- Masking `0x60` (bits 6:5) reads every red site as ownerless: red bytes are `0x81`/`0x82`/`0x9a`, and `0x82 & 0x60 == 0`. Under the old row, 5 of the 13 capital sites in the three fixed eras (all five red ones) read as neutral.
- Bit 7 is part of the owner pair, not an active flag: a blue capital is `0x41` (bit 7 clear) and a red one is `0x81`/`0x82` (bit 7 set). "Active" is "byte != 0" plus subtype `< 3`.
- Capital sites per era, read from `extracted/data/cbr_type_by_era.json` (`(byte&7) in {1,2}`, owner `byte&0xc0`): 1918 → 3, 1942 → 6, 1986 → 4, 2023 and ???? → 0 in the file (rolled at launch). Owners agree with the original's turn-0 RAM; see `B3_CAPITALS.md` and `ERA_PHASE_B_SPEC.md` R6/B-3.
- `0x906` (`unit_status`, row below) and the unit tables in `SYSTEMS.md`/`MOVEMENT.md`/`COMBAT.md` still say bits 6:5. That is **unverified, not corrected** — this note covers the site byte only.
  - *Superseded 2026-11-14:* the `0x906` half is now measured (T-008, closed in §19) and the row
    below reads bits 7:6 owner / bits 3:0 kind; the record header no longer carries the UNVERIFIED
    tag (landed from `323e5e7` under the PM's content approval of 2026-11-14 13:35, Review Log;
    docs-only, no deploy, under frodo's docs read). The sentences above about
    `SYSTEMS.md`/`MOVEMENT.md`/
    `COMBAT.md` are kept as the 2026-11-11 wording they were written under.

**Measured, 2026-12-02 (`0x1102` bits 4:3 in the concealed era).** In era index 4 (????, the port's `9999`),
bits 4:3 are the per-seat "known" bits, and they are the once-only memory of the sight sweep
(`PB-471`, room 12012/12013):
- `FUN_188b_06f6` @ `188b:06f6` refuses a site whose viewer bit is already set: `param_4 != 1 ||
  (b & (param_5 * 8 + 8)) == 0` (`:6780`) — blue tests `0x08`, red `0x10`.
- The sweep `FUN_1c0d_08e4` @ `1c0d:08e4` writes exactly that bit at `:9392` (`0x40 >> 3` / `0x80 >> 3`).
- Both callers of the sweep sit inside `if (3 < *(uint*)0x19e)` (`:9146`/`:9153`, `:4823`/`:4824`), so
  the whole branch exists only in era index 4. `DS:0x19e` is the era index (`ERA_SETUP.md`: 1918=0,
  1942=1, 1986=2, 2023=3, ????=4); a live 1986 session read `0x19e = 2` and the line never fired.
- The loader's `or byte [bx+0x1102], 0x18` at `20b1:0c13` (eras < 3, next section) is why the fixed
  years open with both bits already set; `????` does not take that write.

**Known site types** (from strings): `capital`, `city`, `oilfield`, `docks`, `base`, `ocean`, `plain`, `forest`, `mountain`, `desert`, `jungle`, `polar`, `wasteland`.

**Known cities** (from strings): Washington, Moscow, London, Paris, Berlin, Tokyo, Beijing, Cairo, New York, Los Angeles, Chicago, Houston, Denver, Boston, Atlanta, Detroit, Seattle, St Louis, Toronto, Mexico City, Caracas, Rio de Janeiro, Havana, Buenos Aires, Madrid, Lisbon, Rome, Warsaw, Prague, Budapest, Vienna, Stockholm, Oslo, Copenhagen, Helsinki, Leningrad, Gorkiy, Novosibirsk, Kharkov, Smolensk, Sevastopol, Archangel, Istanbul, Jerusalem, Tehran, Baghdad, Riyadh, Cairo, Khartoum, Johannesburg, Lagos, Nairobi, Dakar, Algiers, Casablanca, Bamako, Timbuktu, Mogadishu, Addis Ababa, Mombasa, Dar es Salaam, Dar es Salaam, Kinshasa, Brazzaville, Luanda, Windhoek, Maputo, Beira, Lourenco Marques, Durban, Port Elizabeth, Cape Town, Bloemfontein, Pretoria, Salisbury, Lusaka, Ndola, Kitwe, Dar es Salaam, Zanzibar, Mombasa, Nairobi, Kampala, Dodoma, Arusha, Mogadishu, Hargeisa, Berbera, Bosaso, Kismayo, Merca, Brava, Barawa, Marka, Afgooye, Beledweyne, Jowhar, Baidoa, Bardera, Kismayo, Luanda, Benguela, Lobito, Namibe, Moçâmedes, Huambo, Kuito, Cabinda, Soyo, N'zeto, M'banza-Kongo, Malanje, Uíge, Luena, Lichinga, Nampula, Quelimane, Tete, Chimoio, Manica, Beira, Inhambane, Xai-Xai, Maputo, Matola, Marracuene, Boane, Manhiça, Moamba, Namaacha, Matutuíne, Chókwè, Govuro, Machanga, Pebane, Chókwè, Xai-Xai, Inhambane, Vilankulo, Chandungua, Massangana, Govuro, Machanga, Pebane, Chókwè.

**Regions** (84 total, from strings): USA, USSR, W Germany, E Germany, Poland, Czechoslovakia, Hungary, Romania, Bulgaria, Yugoslavia, Albania, Greece, Turkey, Iran, Iraq, Saudi Arabia, Libya, Egypt, Syria, Israel, Jordan, Lebanon, Yemen, Oman, UAE, Qatar, Bahrain, Kuwait, Pakistan, India, Bangladesh, Burma, Thailand, Vietnam, Laos, Cambodia, Malaysia, Indonesia, Philippines, Japan, South Korea, North Korea, China, Mongolia, Afghanistan, Nepal, Bhutan, Sri Lanka, Maldives, Myanmar, Papua New Guinea, Australia, New Zealand, Canada, Mexico, Cuba, Haiti, Dominican Republic, Jamaica, Trinidad, Barbados, Guyana, Suriname, French Guiana, Ecuador, Peru, Bolivia, Paraguay, Uruguay, Chile, Argentina, Brazil, Venezuela, Colombia, Panama, Costa Rica, Nicaragua, Honduras, El Salvador, Guatemala, Belize, Honduras, El Salvador, Guatemala, Belize.

---

## 4. World Map — the 30-slot air table (was: "Regions")

**SUPERSEDED, 2026-12-13 (PB-780, room 15918/15922/15924).** This section used to read the five
arrays below as an 84-region record run ("84 regions. Each region is a ~10-byte record accessed via
index 0..83"). That reading is superseded and the labels were wrong: the arrays are the aircraft
table and each one is **30 slots**, not 84. The region index is a different byte and lives in §3 —
`0xcb46` + `i`, `site_region`, "which of 84 regions this site belongs to" — and the 84 region *names*
come from strings, not from any record run at these offsets.

Why the old reading could never be right (arithmetic on the bases, not a preference): the five bases
are 30 slot-widths apart, and every gap is exactly the array's own stride.
- `0x130a` x, word stride 2: `0x130a`-`0x1345` is 60 bytes = 30 words, and `0x1346` is the next array.
- `0x1346` y: `0x1346`-`0x1363` is 30 bytes. `0x1364` owner: `0x1364`-`0x1381` is 30 bytes.
- `0x1382` site: `0x1382`-`0x139f` is 30 bytes. `0x13a0` unready: `0x13a0`-`0x13bd` is 30 bytes.
At index 30 the x array would land on `0x1346`, the first byte of the y array: an 84-long run would
have the arrays overwriting each other from slot 30 up.

| Offset (base + index) | Size | Type | Name | Evidence |
|-----------------------|------|------|------|----------|
| `0x1364` + `i` | 1 | `byte` | `air_slot_owner` | owner in bits 7:6 (`& 0xc0`), carrying `0x40`/`0x80` and bit 3 = ready. The plane creator (verb 5, `1ac5:008e`) writes `side*0x40 + 0x40 \| 8` at `:8191-8196`; `AI.md` §10 Q2 |
| `0x130a` + `i*2` | 2 | `uint` | `air_slot_x` | word, stride 2 (30 words); written with the y byte by the same creator at `:8191-8196` |
| `0x1346` + `i` | 1 | `byte` | `air_slot_y` | same writer, `:8191-8196` |
| `0x1382` + `i` | 1 | `byte` | `air_slot_site` | site \| `0x80`: written at `:8191-8196`, and set as `site \| 0x80` by the AI's launch arm at `:1940` |
| `0x13a0` + `i` | 1 | `byte` | `air_slot_unready` | readiness/retask nibble: the launch verb's target (`1ac5:09c4`) adds 8 at `:8567` |

Consumers, both read in `AI.md` §10 Q2: the AI's air dispatch `FUN_107e_1bec` walks this table with
its bound of `0x1e` at `:1843-1849`, and it acts by queueing the player's own verbs — verb 6 launch
(`:1940` → `1ac5:09c4`) or verb 7 strike (queued from `FUN_107e_22ee` at `:2205` → `1ac5:0dbe`).
The old row names (`region_coords`, `region_type`, `region_controller`, `region_flags`,
`region_active`) are retired with the reading.

---

## 5. World Map — Distance Matrix

| Offset | Size | Type | Name | Evidence |
|--------|------|------|------|----------|
| `0xc394` | 54×100 | `byte[5400]` | `distance_matrix` | FUN_1000_0000 — 100 sites × 54 regions; `FUN_188b_0018` uses this for terrain checks |
| `0xc4a8` | 50 | `byte[50]` | `mission_sites` | FUN_107e_336a — up to 50 site indices for current mission |

---

## 6. Units

100 unit records. **There is no 16-byte record:** every field is a *parallel array* indexed by
the same record number 0..99, with stride 1 or 2. The per-piece pass reads them by index — it
never dereferences a record pointer (T-008 disassembly, `decompiled.c:4369-4595`; corrected
2026-11-12, supersedes the "~16-byte record" claim).

The pass walks a **visit-order table**, not the records in order:

| Offset | Size | Type | Name | Evidence |
|--------|------|------|------|----------|
| `0xde2` + `k` | 1 | `byte[100]` | `unit_visit_order` | `FUN_15f4_0002` 4506: `0x147a = byte[0x147c + 0xde2]`; built by `FUN_15f4_0608` 4637-4663 as a shuffled copy of `0xd7e`; live dump is a permutation of 0..99 |
| `0xd7e` + `k` | 1 | `byte[100]` | `unit_shuffle_buf` | `FUN_15f4_0598` 4626-4628 swaps two entries; `FUN_15f4_0664` also iterates it |
| `0x147a` | 2 | `uint` | `unit_pass_index` | 4506, 4509 — current unit record index, driven by the table above |
| `0x147c` | 2 | `int` | `unit_walk_cursor` | 4499, 4502, 4592-4593 — 0..99, inches forward when `0x3e91 == 0`, wraps at 100 into `FUN_15f4_0664` |
| `0x3e91` | 1 | `char` | `unit_pass_delay` | 4386 gate, 4390/4397/4428/4457/4468/4481 writes — the speed-paced divider (`7 - speed`, frame masks at speeds 4-6) |

Per-unit fields, all indexed by the record number 0..99:

| Offset (base + i) | Size | Type | Name | Evidence |
|-------------------|------|------|------|----------|
| `0x1b6` + `i*2` | 2 | `uint` | `unit_x` | 4511 `iVar7*2 + 0x1b6`; **a plain 16-bit x, not `x*256+y`** (corrected 2026-11-14, see the note below). Compared against `0x96e` at 4520 |
| `0x286` + `i` | 1 | `byte` | `unit_y` | 4512 read as the current y and compared against `0xa3e` at 4520; 5082 compares it against `0x4f6`. **Was mislabelled `unit_type`; the y reading is what the code does.** |
| `0x426` + `i*2` | 2 | `uint` | `unit_dest_x` | 5082 compared with `0x1b6`; **a plain 16-bit x**, not packed (same correction) |
| `0x4f6` + `i` | 1 | `byte` | `unit_dest_y` | 5083 compared with `0x286` |
| `0x6fe` + `i*2` | 2 | `word` | `unit_move_points` | 4526/4588 spend, 4791-4813 refill; capped at 0x50 (`if < 0x50` 4797) |
| `0x836` + `i` | 1 | `byte` | `terrain_class` | TERRAIN CLASS of the cell the piece stands on (PB-670; written on placement, `FUN_16ee_1374` 5969-5970); indexes `0x1976`. Earlier docs called it `unit_side` |
| `0x89e` + `i` | 1 | `byte` | `unit_strength` | 4513, 4566; compared to 0x50 and 0x3d elsewhere |
| `0x906` + `i` | 1 | `byte` | `unit_status` | 4509-4524, 4589, 4794. **Measured 2026-11-12:** bits 7:6 = owner (`& 0xc0` == side*0x40 + 0x40, `FUN_15f4_0e7a` 5076-5086; written at creation `FUN_1ac5_008e` 8183 as `0x2e22[slot]`, whose slots 0-4 read `1 2 7 8 9`), bits 3:0 = kind (`& 0xf`, indexes `0x19a6`). Bit 7 is not an "active" bit. The old "bits 6:5" wording is wrong. |
| `0x96e` + `i*2` | 2 | `uint` | `unit_target_x` | 4520 compared against `0x1b6`, stride 2. **Was listed as a 1-byte target_y; that is wrong.** A plain 16-bit x, not a packed word. |
| `0xa3e` + `i` | 1 | `byte` | `unit_target_y` | 4520 compared against `0x286` |
| `0xbde` + `i` | 1 | `byte` | `unit_link` | 4544 (`!= 0xff` and flag 0x20), 7040-7065 — 0xff sentinel, otherwise a unit index |
| `0xc46` + `i` | 1 | `byte` | `unit_flags` | 4515, 4519/4522 (0x40 has-destination), 4544 (0x20), 4586 (0x08 and 0x10), low 3 bits = movement state |
| `0xd16` + `i` | 1 | `byte` | `unit_settle` | 4570-4578 — counts down; 1 clears to 0 once the unit has settled |
| `0x62e` + `i*2` | 2 | `uint` | `?` | **UNVERIFIED.** The old `unit_target_x` name is redundant next to `0x96e` (`unit_target_x`); not read in the pass. |
| `0x55e` + `i*2` | 2 | `uint` | `?` | **UNVERIFIED.** Old `unit_misc1`; not read in the pass. |
| `0x3588` + `i*2` | 2 | `uint` | `unit_current_site` | Not re-checked this pass (old: FUN_107e_336a, 0xff = at sea) |
| `0x3650` + `i*2` | 2 | `uint` | `unit_flags` | Not re-checked this pass (old: FUN_107e_2ff4, bit 10 moving, 9 at sea, 8 at site) — do not assume the bit numbering |

### Unit coordinates are a plain x word and a y byte (corrected 2026-11-14)

`0x1b6 + i*2`, `0x426 + i*2` and `0x96e + i*2` are **plain 16-bit x values**, not `x*256+y` words.
The read sites that settle it are all in `decompiled.c`:

- `calculate_distance(x1, y1, x2, y2)` (`:472`) takes the four coordinates separately and wraps x at
  320 (`0x140`, half-swap when `|dx| > 0xa0`), so both x arguments must be full-width values.
- `FUN_107e_0fa4` `:1407` and `:1477` call it as
  `calculate_distance(word[0x1b6], byte[0x286], word[0x1b6], byte[0x286])` — argument 1 is the
  width-2 slot and argument 2 the width-1 slot.
- `FUN_107e_0fa4` `:1524` averages a current position with a destination:
  `x = (word[0x1b6] + word[0x426]) >> 1`, `y = (byte[0x286] + byte[0x4f6]) >> 1`. An average only
  lands on the board if both operands are plain coordinates; on a packed word it would produce a
  nonsense pair.
- `FUN_15f4_0e7a` `:5082-5083` compares dest x with current x and dest y with current y.

Live probe (`local/q45/q45-units2.py`, 2026-11-14, 31 active records on the 1942 board): read as
packed, 3 records fall outside the 320x200 world (i=50 y=253, i=57 y=252, i=58 y=255) and 28 read
`x=0`; read as `x = u16[0x1b6 + i*2]`, `y = u8[0x286 + i]`, 31/31 land in the world and the blue
pieces are the cells the war-room cursor names — `(130,34) (154,26) (166,44) (175,28) (267,45)`.

Earlier findings checked: `notes/t013/t013_units.py` (the T-013 round-0 dispositions capture) already
read x as a word and y as a byte, so the opening-disposition table is unaffected. `docs/re/MOVEMENT.md`
repeated the packed wording in its per-piece-pass table and is corrected with this note. The one
finding that described `0x1b6` as stale (`x=0`) was harness state in a paused setup modal; it reads
the same under either decode.

Per-kind and per-side tables the pass reads:

| Offset | Size | Name | Live bytes (1986, 2026-11-12) | Evidence |
|--------|------|------|-------------------------------|----------|
| `0x19a6` + kind | 10 | `unit_kind_allowance` | `0 12 24 0 0 36 36 40 40 40` for kinds 0-9 | 4589 spends `byte[kind + 0x19a6] >> 1`; 4788/4794 refills from it; 5081 requests it per unit. Extent bounded by the string at `0x19b0`. |
| `0x19a2` + kind | 8 | `unit_kind_allowance_ai` | `35 5 31 0 0 12 24 0` | 4811, used instead for AI-owned kinds 5-6 |
| `0x1976` + terrain | 16 | `terrain_step_cost` | `20 20 20 20 20 20 20 20 20 30 40 20 60 50 50 00` | 4518 `0x1976[0x836]` compared against and debited from the piece's `0x6fe` (PB-670). Earlier docs read the first four bytes as four sides |
| `0x2e16` + slot | 11 | `unit_price_div40` | `10 20 10 10 20 20 10 5 10 10 10` | Price reads at 8172/8229/8234 (`byte*0x28` = 40 x price) |
| `0x2e22` + slot | 5 | `unit_slot_kind` | `1 2 7 8 9` (slots 0-4) | 8183 writes `kind | side*0x40 + 0x40` at purchase; slots >= 5 take the air/satellite paths |

Kind numbers 1/2/7/8/9 are **measured** and named off the `COMBAT.md` s2 matrix rows live legs
pinned: 1 infantry, 2 tank, 7 submarine, 8 cruiser, 9 carrier. PB-470 read the writer of the kind:
`0x2e22` holds `1 2 7 8 9` for purchase slots 0-4 and `FUN_1ac5_008e` 8183 stores that byte in
`0x906`. The allowance bytes fit the manual's orderings (tank 2x infantry, sea above land, air above
sea): `1=12, 2=24, 5/6=36, 7-9=40`. Kind 3 is entrenched infantry (1 + 2, `COMBAT.md` s4); 5/6 are
AI-side hulls; 4 unused. Live 1986 pieces carry kinds 2, 3, 5, 7, 8, 9.

**Unit types** (from strings): carrier, cruiser, submarine, aircraft, paratroop, transport, tank,
infantry, coastgn (coastal gun), airship, airdrop, airtank, killsat (killer satellite), spysat
(spy satellite), blowsat (blow satellite), nuke (nuclear), ksub (killer submarine). These are
names in the executable's strings, not a verified code->name table; §13's numeric codes are
inferred from PAN filenames and are not confirmed against `unit_status & 0xf`.

---

## 7. Overlay System

| Offset | Size | Type | Name | Evidence |
|--------|------|------|------|----------|
| `0xc4ec` | 2 | `uint` | `frame_counter` | FUN_1000_0000 — incremented each frame |
| `0xc4ea` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xc6f0` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xc704` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xc706` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xc7ae` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0xc7ac` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0x3e7b` | 2 | `uint` | `?` | FUN_1000_0000 |
| `0x3e87` | 2 | `uint` | `turn_timer` | FUN_1000_0000 — countdown for turn |
| `0x2541` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x2724` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x2757` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x27a1` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x2bad` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x2c85` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x2a78` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x298d` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x2ffd` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x3cdc` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x3480` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x34d5` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x3edb` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x38df` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x336f` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x3572` | ? | `uint` | `?` | FUN_1000_0000 — overlay/graphics |
| `0x3bd6` | 18 | `char[18]` | `?` | FUN_107e_3bd0 — 9×2 byte array, compared against calculated coordinates |
| `0xc814` | 30 | `char[30]` | `?` | FUN_107e_4dac — 10×3 byte array, used for path generation |
| `0x6df4` | 2 | `uint` | `mission_queue_size` | FUN_107e_336a — queue size, set to `param_1 << 1` (min 4) |
| `0x6df6` | 2 | `uint` | `mission_queue_count` | FUN_107e_314e — number of entries in queue |
| `0x1bc7` | ? | `byte[]` | `mission_queue` | FUN_107e_314e — queue entries, size = `6df4` |

---

## 8. File System / Overlay Files

| File | Purpose | Evidence |
|------|---------|----------|
| `CHQ.EXE` | Main executable | String reference |
| `CHQ-??.REP` | Replay/film file | String reference, `xxCHQ-12.rep` |
| `C_HQ.REP` | Replay file | String reference |
| `c_hq.rep` | Replay file (lowercase) | String reference |
| `OMAP.PIC` | Overworld map image | String reference |
| `WORLD.PIC` | World map image | String reference |
| `SATLLOB.PIC` | Satellite globe image | String reference |
| `SHIELDS.PIC` | Shield/overlay image | String reference |
| `UNITS.PIC` | Unit sprites image | String reference |
| `FCITY.PAN` | City sprite | String reference |
| `LCITY.PAN` | City sprite (variant) | String reference |
| `CARRIER.PAN` | Carrier sprite | String reference |
| `CRUISER.PAN` | Cruiser sprite | String reference |
| `SUB.PAN` | Submarine sprite | String reference |
| `KSUB.PAN` | Killer submarine sprite | String reference |
| `AIRSHIP.PAN` | Airship sprite | String reference |
| `AIRTANK.PAN` | Airtank sprite | String reference |
| `AIRDROP.PAN` | Airdrop sprite | String reference |
| `BOMBCITY.PAN` | City bombing sprite | String reference |
| `BOMBMEN.PAN` | Bombing men sprite | String reference |
| `BOMBOIL.PAN` | Oilfield bombing sprite | String reference |
| `BLOWSAT.PAN` | Blow satellite sprite | String reference |
| `KILLSAT.PAN` | Killer satellite sprite | String reference |
| `SPYSAT.PAN` | Spy satellite sprite | String reference |
| `NUKE.PAN` | Nuclear sprite | String reference |
| `COASTGN.PAN` | Coastal gun sprite | String reference |
| `DOGFIGT.PAN` | Dogfight sprite | String reference |
| `TANKS.PAN` | Tank sprite | String reference |
| `TRNSPRT.PAN` | Transport sprite | String reference |
| `WAR2.PAN` | War sprite | String reference |
| `LBASE.PAN` | Base sprite | String reference |
| `LOIL.PAN` | Oilfield sprite | String reference |
| `SUBTRGT.PAN` | Sub target sprite | String reference |
| `XXX.PAN` | Generic sprite | String reference |
| `CBR_DIST.DAT` | CBR (chemical/biological/radiological?) distance data | String reference |
| `CBR_REGN.DT` | CBR region data | String reference |
| `CBR_SET.DAT` | CBR set data | String reference |
| `CBR_TYPE.DT` | CBR type data | String reference |
| `TMAP.DAT` | Terrain map data (movement rules) | String reference |
| `REGIONS.DAT` | Region data | String reference |
| `CITY.DAT` | City data | String reference |
| `FLAGS.CAT` | Flags catalog | String reference |
| `HQANIMS` | Animation directory | String reference |
| `HQFLAGS` | Flags directory | String reference |
| `HQGRAPHICS` | Graphics directory | String reference |
| `HQSOUND` | Sound directory | String reference |
| `HQLAYOUT.` | Layout files | String reference |
| `CMPCRLD.DAT` | World comparison data | String reference |
| `SOUND.DRV` | Sound driver | String reference |
| `ADLIB.DRV` | AdLib sound driver | String reference |
| `ROLAND.DRV` | Roland sound driver | String reference |
| `TANDY.DRV` | Tandy sound driver | String reference |
| `IBM.DRV` | IBM sound driver | String reference |
| `THEMEIBM.SNG` | IBM theme song | String reference |
| `NETWORK.OVL` | Network overlay | String reference |
| `SERIAL.OVL` | Serial overlay | String reference |
| `EGRAPHIC.EXE` | Graphics executable | String reference |
| `HQ.MAC` | Macro file | String reference |
| `COMMAND H.Q. MANUAL.` | Manual reference | String reference |
| `MODEM.INI` | Modem configuration | String reference |
| `FONTS.CHQ` | Font data | String reference |
| `ANIMS\` | Animation directory | String reference |
| `SAVE\` | Save directory | String reference |

---

## 9. Sound Drivers

| Driver | Purpose | Evidence |
|--------|---------|----------|
| `adlib.drv` | Yamaha OPL3 AdLib | String reference |
| `roland.drv` | Roland MT-32 / CM-32L | String reference |
| `tandy.drv` | Tandy 1000 sound | String reference |
| `ibm.drv` | IBM PC Speaker | String reference |
| `THEMEIBM.SNG` | IBM theme song | String reference |

---

## 10. Input Devices

| Device | Evidence |
|--------|----------|
| Keyboard | `KEYBOARD SENSITIVITY` string |
| Mouse | `MOUSE SENSITIVITY` string |
| Joystick | `JOYSTICK SENSITIVITY` string, `No joystick found` string |

---

## 11. Communication Protocols

| Protocol | Evidence |
|----------|----------|
| Serial modem | `MODEM/PHONE`, `DIRECT SERIAL`, `AT&T5&T0`, `ATS0=0S2=43S12=50`, `ATS7=30S9=6S10=50` |
| LAN | `NETWORK/LAN` string |
| Packet sync | `RE-SYNCH`, `OUT of SYNCH`, `packet error`, `Testing Sync` |

---

## 12. Game Eras / Years

| Year | Evidence |
|------|----------|
| 1918 | String reference — starting era |
| 1942 | String reference — second era |
| 1986 | String reference — third era |
| 2023 | String reference — final era |
| ???? | String reference — unknown era |

---

## 13. Unit Type Codes (Inferred)

From string evidence and function analysis:

| Code | Type | Evidence |
|------|------|----------|
| 0 | Unknown | — |
| 1 | Carrier | `CARRIER.PAN` |
| 2 | Cruiser | `CRUISER.PAN` |
| 3 | Submarine | `SUB.PAN` |
| 4 | Killer Sub | `KSUB.PAN` |
| 5 | Aircraft | `AIRSHIP.PAN` |
| 6 | Airtank | `AIRTANK.PAN` |
| 7 | Airdrop | `AIRDROP.PAN` |
| 8 | Killsat | `KILLSAT.PAN` |
| 9 | Spysat | `SPYSAT.PAN` |
| 10 | Blowsat | `BLOWSAT.PAN` |
| 11 | Nuke | `NUKE.PAN` |
| 12 | Coastal Gun | `COASTGN.PAN` |
| 13 | Dogfighter | `DOGFIGT.PAN` |
| 14 | Tank | `TANKS.PAN` |
| 15 | Transport | `TRNSPRT.PAN` |
| 16 | Infantry | — |
| 17 | Paratroop | — |

---

## 14. Site Type Codes (Inferred)

| Code | Type | Evidence |
|------|------|----------|
| 0 | Ocean | `ocean` string |
| 1 | City | `city` string |
| 2 | Capital | `capital` string |
| 3 | Oilfield | `oilfield` string |
| 4 | Docks | `docks` string |
| 5 | Base | `base` string |
| 6 | Plain | `plain` string |
| 7 | Forest | `forest` string |
| 8 | Mountain | `mountain` string |
| 9 | Desert | `desert` string |
| 10 | Jungle | `jungle` string |
| 11 | Polar | `polar` string |
| 12 | Wasteland | `wasteland` string |

---

## 15. Side Codes

| Code | Side | Evidence |
|------|------|----------|
| 0x50 | BLUE | String reference; `c350` = 0x50 for Blue |
| 0xc0 | RED | String reference; `c350` = 0xc0 for Red |
| 0x90 | BLUE (inverted) | `c350 ^ 0xc0` — Blue becomes 0x90 |
| 0x30 | RED (inverted) | `c350 ^ 0xc0` — Red becomes 0x30 |

---

## 16. Overlay Memory Layout

| Segment | Functions | Purpose |
|---------|-----------|---------|
| 0x1eb5 | 43 | Overlay/graphics system — sprite loading, rendering |
| 0x259b | 29 | Overlay management — load/unload |
| 0x2541 | 21 | Overlay management — memory allocation |
| 0x2724 | ? | Overlay management — random number / timer |
| 0x2757 | ? | Overlay management |
| 0x27a1 | ? | Overlay management |

---

## 17. Mission Queue Format

The mission queue (at `0x1bc7`) is a circular buffer of up to 50 entries. Each entry is 1 byte (site index). The queue is managed by:

- `FUN_107e_314e(max_entries, fill_value, empty_value)` — initialize queue
- `FUN_107e_319a(entry, value, site_index)` — add entry
- `FUN_107e_322a()` — get next entry (weighted random selection)

Queue entries are site indices (0-99) that represent targets for current missions.

---

## 18. Turn Budget Table

The `turn_budget_table` at `0x2e16` has 10 entries. These control how many turns each side gets per game turn, based on the `local_6` value (which appears to be a "priority" or "action type" code):

| Index | Purpose |
|-------|---------|
| 0 | ? |
| 1 | ? |
| 2 | ? |
| 3 | ? |
| 4 | ? |
| 5 | ? |
| 6 | ? |
| 7 | ? |
| 8 | ? |
| 9 | ? |

---

## 19. Open Questions

The following offsets are referenced but their purpose is unclear:

- `0x3b4`, `0x385` — referenced in FUN_1000_0000
- `0xc42a` — referenced in FUN_1000_0000
- `0xc4b0` — referenced in FUN_1000_0000
- `0xe439` — mission queue, but exact format unclear
- `0xe2bc`, `0xe6da`, `0xe78c`, `0xe8de` — per-site values, purpose unclear
- `0xc3b4`, `0xc3b6`, `0xc3b7`, `0xc3b8`, `0xc3ba` — percentage/progress values
- `0x1bc7` — mission queue base, but exact entry format unclear
- `0xc814` — path generation buffer, 30 bytes
- `0x906` + `i` (`unit_status`) — **closed 2026-11-12 (T-008).** The writer is read:
  `FUN_1ac5_008e` 8183 stores `kind | side*0x40 + 0x40`, and `FUN_15f4_0e7a` 5079 compares
  `(status & 0xc0) == side*0x40 + 0x40`. Bits 7:6 = owner, bits 3:0 = kind. See §6.
- `0x19a6` kind -> unit-name mapping — **closed 2026-12-01 (PB-470).** The writer of the kind is
  read: `FUN_1ac5_008e` 8183 stores `0x2e22[slot]` in `0x906`, and slots 0-4 read `1 2 7 8 9`.
  1/2/7/8/9 = infantry/tank/submarine/cruiser/carrier is the `COMBAT.md` s2 matrix numbering;
  `0x1a01` is not this table. See §6.
- `0x62e`, `0x55e` per-unit words — still unread; the old `target_x`/`misc1` names are not
  supported by the per-piece pass.
