// The match's OPENING attitude table (PB-562), seeded from the site records.
//
// The original does this in its scenario loader, decompiled.c 13660-13734:
//
//   13672  *(byte *)(country + 0x13e4) = 0;              // zero the table first
//   ...
//   13706  uVar6 = *(byte *)(site + 0x105a) & 0x3f;      // the site's country
//   13707  if (((byte)local_e & 0xf) == 4 && (local_e & 0xc0) != 0) {
//   13708    if ((local_e & 0x40) == 0) cVar2 = -1; else cVar2 = 1;   // sign
//   13714    uVar7 = (local_e & 0x30) >> 4;               // magnitude, 0..3
//   13719    if (uVar7 == 0) local_4 = 1;                 // 0 reads as 1
//   13723    *(char *)(uVar6 + 0x13e4) += cVar2 * local_4;            // summed per country
//   }
//   13725  local_e = local_e & 0xcf;                      // the magnitude is cleared after
//
// So a country opens the match with an opinion, not with zero: the low nibble 4 marks a record
// that speaks, bit 0x40 is the sign (clear = against), and bits 0x30 are 1..3 with 0 meaning 1.
// The byte written back to 0x1102 is masked with 0xcf, which is why the baked era table's `type`
// cannot reconstruct this and the raw byte rides beside it (tools/bake_eras.mjs, PB-562).
//
// This is a match-setup read. It never runs on a strike: aftermath.shiftAttitude owns the moves.

// A signed byte at 0x13e4 in the archive; the same limit the sweep's own clamp uses.
export const ATTITUDE_LIMIT = 0x7f;

// The 0x1102 byte for a site, as a contribution to its country. null when the site does not speak:
// a low nibble other than 4, or both 0xc0 bits clear (the loader's own conjunction at 13707).
export function attitudeContribution(byte) {
  const value = Number(byte);
  if (!Number.isInteger(value) || value < 0 || value > 0xff) return null;
  if ((value & 0x0f) !== 4) return null;
  if ((value & 0xc0) === 0) return null;
  const sign = (value & 0x40) !== 0 ? 1 : -1;
  const magnitude = (value & 0x30) >> 4 || 1;
  return sign * magnitude;
}

// Seed the ledger for a site list. `sites` are the match's opening records (match.mjs `opening`),
// which carry `country_id`; the raw byte comes from `site.attitudeByte` when present, else from
// `byteById` (a Map/object keyed by site id - openMatch passes the era table's raw byte, kept out
// of the site table because pb511 pins that hash and every wire payload carries those rows).
// Docks, wells and a generated board carry no byte and are skipped, exactly as the archive's 0x54
// record walk does not see them.
//
// Returns the ledger only - the shape aftermath.attitudeLedger already reads (a plain object keyed
// by country). Countries whose contributions sum to 0 are absent, which keeps "no opinion" and
// "opinions cancelled" the same read, and keeps the object small.
function byteLookup(byteById) {
  return (site) => {
    if (site && site.attitudeByte !== undefined) return site.attitudeByte;
    if (!byteById || !site || site.id === undefined || site.id === null) return undefined;
    return typeof byteById.get === "function"
      ? byteById.get(String(site.id))
      : byteById[String(site.id)];
  };
}

export function seedAttitude(sites, byteById = null) {
  const out = {};
  const list = Array.isArray(sites) ? sites : [];
  const lookup = byteLookup(byteById);
  for (const site of list) {
    if (!site) continue;
    const country = Number(site.country_id);
    if (!Number.isInteger(country) || country < 0) continue;
    const delta = attitudeContribution(lookup(site));
    if (delta === null) continue;
    const next = (out[String(country)] || 0) + delta;
    // The archive stores a signed byte, so a sum past the limit would wrap there. No 1990 scenario
    // comes close (1986's largest is 13); clamp rather than reproduce a wrap nobody can reach.
    out[String(country)] = Math.max(-ATTITUDE_LIMIT, Math.min(ATTITUDE_LIMIT, next));
  }
  return out;
}

// The same read with provenance, for a report or a test that wants the sites it ignored.
export function seedAttitudeReport(sites, byteById = null) {
  const list = Array.isArray(sites) ? sites : [];
  const lookup = byteLookup(byteById);
  const seeded = [];
  const skipped = [];
  for (const site of list) {
    if (!site) continue;
    const country = Number(site.country_id);
    const delta = attitudeContribution(lookup(site));
    if (delta === null || !Number.isInteger(country) || country < 0) {
      skipped.push({ id: site.id === undefined ? null : site.id, reason: delta === null ? "silent" : "no-country" });
      continue;
    }
    seeded.push({ id: site.id === undefined ? null : site.id, country, delta });
  }
  return { ledger: seedAttitude(list), seeded, skipped };
}
