# PB-597 — the three PB-589 open questions, answered from the objects

Base `0d2dc1e` (tip of the ac58293 chain), branch `pb597-589-open`. No `web/` byte in this commit:
research only. Source of every claim: `modern/docs/ghidra/export/decompiled.c` (line numbers below) and
`modern/extracted/exe/CHQ_unpacked.EXE` (file offsets below).

## (3) Can the 8-bit timer store at `decompiled.c:25987` be reached?

**UNVERIFIED as reachable in a live match.** The store runs on every call; a value above 255 does not.
No port change.

- The write loop `25981-25988` always executes: `local_14` is seeded to 1 at `25945`, so the loop
  body runs at least once even when the scan appends nothing. What the question really asks is
  whether `local_e`/`local_c` can exceed 255, i.e. whether the `char` store truncates.
- Ceiling of the pooled timer: `total = sum + floor(price*80/3)/caps` (`25975`), `timer = total/count`
  (`25976`), max price byte `0x2e16[type]` for a type < 6 unit is 20, so the price term is at most
  `533` when `caps = 1`.
- `count = 1 + (owned records 0..63 with d^2 < 401)` (`25965-25974`, loop bound `0x40`). A build site
  the side owns is inside its own radius, so `count >= 2`; `533/2 = 266 > 255`, so **caps = 1 alone is
  enough** for the truncation. (266 stores as 10 through a `char`.)
- `caps = 1 + (owned records 0..63 with subtype < 3)` (`25961-25963`), so `caps = 1` means the side owns
  **no capital at all**. `FUN_1c0d_000c @ 1c0d:000c` (`8982-8999`) returns 1 exactly when a side has no
  site with `byte != 0 && (byte&7) < 3` under its owner bits, and its callers (`9223`, `9237`) award the
  match on it. So a side with `caps = 1` has lost every capital and is about to lose the game.
  The only window is the buy between that loss and the end check; no measurement exists for it.
- Second path ruled out: a capital at record id >= 64, where the `0..63` caps scan would miss it. Every
  drawn capital is folded into `0..63` by the picker `FUN_23aa_0b18 @ 23aa:0b18` (`17064-17077`):
  `for (local_4 = rand(); 0x3f < local_4; local_4 = local_4 - 0x40) {}`, and it retries until the
  record is exactly subtype 4 (`while (byte != '\x04')`), i.e. a plain city. The file's capitals are
  ids 10/11/17/35/62/63 in every era.
  So the `0..63` bound in both `caps` and the write list never drops a capital.

Port: `web/server/readiness.mjs:99-108` keeps a whole round number, no 8-bit cast. Left as-is: the cast
only bites in a state the end check closes.

## (4) Is the exe's capital test `subtype < 3` the same as the port's type 1/2?

**Yes, on every record that can own a site. No port change.** Function `FUN_2dfc_1874 @ 2dfc:1874`,
`25961-25963`.

- The owner test at `25961` is `(byte[0x1102] & 0xc0) == side` with side `0x40` (blue) or `0x80` (red).
  The only subtype-0 encodings in the data are the *absent* byte `0x00`, which fails that test before
  `25962` ever reads it. So `< 3` on an owner-matched record is `{1, 2}`.
- Data, `modern/extracted/data/cbr_type_by_era.json`, all 5 eras, 420 records: subtype 0 appears only
  with owner 0 (era 0: 59 records, era 1: 20); every `(owner, subtype)` pair with owner != 0 has
  subtype 1..5. No owned record carries subtype 0.
- Every store to `0x1102` either preserves or writes a real subtype: file loader; `FUN_23aa_0b46`
  `17091-17092` (writes `owner | 0x18 | (side+1)`, i.e. 1 or 2); `16925` literal 4; `13725-13726`
  (`& 0xcf`, subtype preserved); `17363-17364` (owner bits XOR `0xc0`, subtype preserved); `9392`
  (`| param_5 >> 3` = `0x08`/`0x10`, a status bit, not subtype). No path writes subtype 0 onto an
  owned record.

Port: `web/server/readiness.mjs:35` `CAPITAL_TYPES = {1, 2}` stands.

## (5) Which era string does `0x19e == 4` map to?

**The concealed `????` year. Not 2023 (that is 3). Port matches.** No change.

- Era-name table: `*(undefined2 *)(era*2 + 0x500e)` (`13111`, also `27540`), five words at
  `DS:0x500e` = **`0x401a, 0x4020, 0x4026, 0x402c, 0x4032`**, read from `CHQ_unpacked.EXE` at file
  offset **227518** (hex `1a40 2040 2640 2c40 3240`); the same file's string block at 223434 reads
  `" 1918\0 1942\0 1986\0 2023\0 ????\0"`. So index 0..4 = 1918, 1942, 1986, 2023, **????**.
- Port: `web/server/readiness.mjs:37` `CONCEALED_ERAS = {"9999", "????"}`, and `capitals.mjs` notes the
  UI renders 9999 as ????. The exe's 4 and the port's 9999 are the same year.

## Found while answering: the drawn capitals never get their subtype (port deviation)

**Confirmed deviation, `web/` byte, NOT committed — lane request.** Patch held at
`/mnt/nas/host-ops/openchq/pb597/pb597-capital-subtype-uncommitted.patch` (3241 B, sha256 `8e400387…`),
worktree clean at `0d2dc1e`.

- Exe: 2023 setup draws two sites and calls `FUN_23aa_0b46(side, site)` for both (`17334-17349`);
  the concealed year does the same for side 0 and side 1 (`16902`, `16922`). `FUN_23aa_0b46`
  (`17091-17092`) writes `(char)side*'@'+0x40 | (char)side*'\b'+8 | (char)side+1`, i.e.
  `owner | 0x18 | (side+1)` — the drawn capital becomes subtype **1/2** (and the 0x18 active bits).
- Port: `web/server/capitals.mjs` `rollCapitals` assigns the owner and leaves `site.type` at 4 (city).
  Measured on the clean tree at `0d2dc1e`, `node web/test/run-one-node.mjs . pb150_income.mjs`:
  `2023 13/7 paying sites off seedOwners (rolled, 0 file owners)`, `ONE_CTX_OK`, rc 0.
- Consequence 1, readiness: `capitalDivisor` (`readiness.mjs:99-108`) returns **1** for 2023 (rolled)
  where the exe has `1 + 1 = 2` - one base (`capitalBase = 1`, pinned at
  `web/test/nodes/pb154_readiness.mjs:85`, "1 owned capital -> caps 2") plus the side's own drawn
  capital, one per side - so the price term for a max-price build is 533 instead of **266**.
  The concealed year is NOT affected: its `match.capitalSet` source is `generated` (the generated-era
  branch in `match.mjs`), its generated capitals already carry site type 1/2, and it never enters the
  rolled re-draw. Measured on the clean tree pre-patch: 9999 divisor 2/2, income 0/0; identical with
  the patch. The earlier `2023/9999 ... 1 + 2 = 3 ... 177` line was wrong on both counts.
- Consequence 2, income: the exe/port rule pays `type4 + max(0, type1 + type2 - 1)`; a drawn
  subtype-4 city stops paying when it becomes 1/2, so Blue 13 -> 12 and Red 7 -> 6 *when the drawn
  site was a city*. A drawn subtype-3 base never paid, so with today's pool the Red count is
  seed-dependent - see the second defect below.
- What a cut needs: write subtype 1 to the first drawn site and 2 to the second (the two are
  behaviourally identical; the exe keeps the subtype with the *site* through the owner swap at
  `17363-17364`, so it must not be re-derived from the side), restrict the draw pool to subtype-4
  records (see below), a node test with a control (caps 1 -> 2, price 533 -> 266, income 13/7 -> 12/6
  once the pool is cities-only; a 9999 control stays 2/2 and 0/0; pin `match.capitalSeed` so the
  drawn ids are fixed), and mutants: both sites subtype 1 / subtype by side / no write / a subtype-3
  site re-admitted to the pool.

## Second defect, found while gating the first: the draw pool admits non-cities

The subtype write in the held patch is correct. The pool it draws from, and the unconditional 12/6
assertion, are not.

- A clean 30-run batch of the patched node: **11 failed** (36.7%), every one the same
  `2023 Red paying sites ... expected 6, got 7` (rc 1); Blue never failed. 5/5 pre-patch runs of the
  unpatched node were rc 0 at 13/7. The 500-seed draw rate below (28.8%) is the same flake.
- 500 random `capitalSeed`s: Blue drew a subtype-4 city 500/500; **Red drew a subtype-3 site
  144/500 (28.8%)**.
- Cause: `capitals.mjs` `holdable()` admits `kind` city/capital/base without testing the subtype
  byte, so `rollCapitals` can draw a base. The exe's picker `FUN_23aa_0b18` (`17064-17077`) retries
  until the record is exactly subtype 4 - item (3) above already says so - so the exe never draws a
  base. A drawn subtype-3 site did not pay before the write, so Red stayed 7.
- Cut: filter the pool to `siteTypeOf(site) === 4` before the draw. With a cities-only pool the drop
  is exactly one city per side and 12/6 is deterministic. Mutant M-4: re-admit a subtype-3 site to
  the pool and `pb150_income` must go red.
