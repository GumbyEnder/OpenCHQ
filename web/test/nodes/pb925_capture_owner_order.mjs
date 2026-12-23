// PB-925: the capture log line must never outrun the owner byte.
//
// Source: frodo #18459/#18461 follow-up #2 (noted in PB-922): in web/server/economy.mjs the
// capture log line ("We liberated ...") is queued before setOwner(...), so if anything throws
// between them the seat is told a city fell when the owner byte did not flip. Manual p.23
// capture semantics: the site changes hands, and the announcement follows the fact.
//
// AC1 audit on base 44e6f5c0 (line numbers are economy.mjs unless named otherwise):
//   capture(), the oil producer (442-462):  setOwner 449 BEFORE the event push 461 - flip-first.
//   occupy(), the capture walk (588-688):   event push 603 BEFORE setOwner 621 - the flagged shape.
//     Between the two sit exactly three calls: the countryWasNeutral read (611, pure),
//     recordNationSway (612, a pure ledger write - late.mjs:435) and recordSiteProvenance
//     (620, a pure ledger write - provenance.mjs:42). None can throw on a well-formed match:
//     no I/O, no config, no arithmetic. setOwner itself (owners.mjs:29-37) is a property write
//     plus a WeakSet add - it cannot throw either. And even if something DID throw between
//     push and flip, the false line is unreachable: `events` is occupy-local, tick.mjs's step
//     loop (200-203) propagates, tickMatch throws, lobby.mjs's delivery (2980-2987) never runs
//     and main.mjs's ticker catch (790-794) swallows the beat. The event dies with the
//     exception - the seat is told NOTHING, not "the city fell". Delivery is strictly gated on
//     occupy() returning normally.
//   Dock sync (695-708):                   setOwner 706, no event at all (PB-320 silent inherit).
//   seedOwners (201, 244):                 opening seed, not a capture, no event.
//   upkeep()'s well-take (1049):           delegates to capture() - flip-first via 449.
//
// AC2 verdict - the card's SECOND branch, zero product bytes: the ordering is already guarded.
// The three interposed calls cannot throw, the flip cannot throw, and the throw-discard
// delivery shape makes a false liberation line architecturally unreachable. Reordering
// setOwner above the event push would be behaviour-neutral (recordNationSway reads the OTHER
// cities' bytes and skips the captured site by identity; recordSiteProvenance never reads
// owner) but would split the walk's documented read-before-write region (604-610: "read before
// the owner byte is written, because `from` is the only record of what the cell was") for zero
// reachable benefit. The invariant is pinned here instead:
//   arm 1 (occupy success): the owner byte flips before occupy() returns the event, the event
//     carries the OLD owner as `from`, and the "We liberated" line built from it is read
//     against the ALREADY-flipped byte.
//   arm 2 (occupy throw-gate): a refused owner write - a site whose owner setter throws, the
//     test double standing in for "something throws between push and flip" - makes occupy()
//     throw and emit zero capture events; no "We liberated" line can be built for an unflipped
//     byte, and the byte still reads the OLD owner.
//   arm 3 (oil success): capture() flips the field's owner before returning the event and the
//     event carries the OLD owner as `from`; the line is read against the flipped byte.
//   arm 4 (oil throw-gate): the same refused write on a field makes capture() throw with zero
//     capture events.
// The mutation instrument is web/test/mutants/pb925_capture_owner_order_mutants.py.
import { logLines } from "../../server/log.mjs";
import { capture, occupy } from "../../server/economy.mjs";

export const name = "pb925_capture_owner_order";

function piece(side, kind, x, y) {
  return {
    id: side + ":" + kind + ":1", side, domain: "land", kind, x, y, path: [], pace: 1,
    facing: null, fighting: null, shots: 0, strength: 100, maxStrength: 100, pinned: false,
  };
}

function board(sites, pieces) {
  return {
    era: "1986",
    round: 3,
    sites,
    pieces,
    seats: { blue: { cash: 0 }, red: { cash: 0 } },
  };
}

function textOf(line) {
  return line && line.text ? String(line.text) : "";
}

// The test double: a site whose owner byte REFUSES the write. The getter answers the walk's
// reads (economy.mjs 601/602/680); the setter throws WITHOUT assigning, so the byte stays on
// the OLD value - the exact shape frodo's follow-up feared: the capture event is already
// queued and the flip has not landed.
function refusingSite(id, name, x, y, kind, owner, extra) {
  const site = Object.assign({ id, name, x, y, kind, country_id: 37 }, extra || {});
  Object.defineProperty(site, "owner", {
    enumerable: true,
    configurable: true,
    get() { return owner; },
    set() { throw new Error("PB925 double: the owner write is refused"); },
  });
  return site;
}

export async function run(ctx) {
  const { fail } = ctx;
  let arm = "1";
  const expect = (condition, message) => {
    if (!condition) fail("pb925 arm " + arm + ": " + message);
  };

  // ---- arm 1: a successful capture flips the owner before the event, and the line reads
  //         the flipped byte ---------------------------------------------------------------
  const city = { id: "tobruk", name: "Tobruk", x: 100, y: 60, kind: "city", owner: "red" };
  const m1 = board([city], [piece("blue", "infantry", 100, 60)]);
  let events1 = null;
  let threw1 = false;
  try { events1 = occupy(m1); } catch (err) { threw1 = true; }
  expect(!threw1, "a standing piece over an enemy city must capture: occupy() threw");
  const took1 = (events1 || []).find((event) => event && event.type === "capture");
  expect(Boolean(took1), "occupy() must emit the capture event: " + JSON.stringify(events1));
  expect(city.owner === "blue",
    "the owner byte must flip before occupy() returns the event: got " + JSON.stringify(city.owner));
  expect(Boolean(took1) && took1.from === "red",
    "the event must carry the OLD owner as from: " + JSON.stringify(took1));
  const lines1 = threw1 ? [] : logLines(m1, "blue", events1, m1.round);
  const line1 = lines1.find((line) => /liberated/i.test(textOf(line)));
  expect(Boolean(line1) && textOf(line1) === "We liberated Tobruk",
    "the capturer must read 'We liberated Tobruk': " + JSON.stringify(lines1.map(textOf)));
  expect(city.owner === "blue",
    "the byte the line is built against must already be the new owner");

  // ---- arm 2: a refused flip emits no line - the event dies with the exception ------------
  arm = "2";
  const refused = refusingSite("tobruk", "Tobruk", 100, 60, "city", "red");
  const m2 = board([refused], [piece("blue", "infantry", 100, 60)]);
  let events2 = null;
  let threw2 = false;
  try { events2 = occupy(m2); } catch (err) { threw2 = true; }
  expect(threw2,
    "a refused owner write must make occupy() throw - the capture event must die with the exception");
  expect(threw2 || !(events2 || []).some((event) => event && event.type === "capture"),
    "a failed flip must never emit a capture event: " + JSON.stringify(events2));
  if (!threw2) {
    const lines2 = logLines(m2, "blue", events2, m2.round);
    expect(!lines2.some((line) => /liberated/i.test(textOf(line))),
      "no 'We liberated' line may be built for an unflipped owner byte: " + JSON.stringify(lines2.map(textOf)));
    expect(refused.owner === "red",
      "the byte must still read the OLD owner when the flip was refused: got " + JSON.stringify(refused.owner));
  }

  // ---- arm 3: the oil producer flips before it returns the event -------------------------
  arm = "3";
  // The fixture PB-186 established: extract row 72, type 5, Baku (192,52) the nearest landmark.
  const field = { id: 72, name: "site_72", x: 189, y: 48, kind: "facility", type: 5, owner: "red", country_id: 37 };
  const baku = { id: "russia_baku", name: "Baku", x: 192, y: 52, kind: "oilfield" };
  const m3 = board([field, baku], []);
  let events3 = null;
  let threw3 = false;
  try { events3 = capture(m3, "blue", 189, 48); } catch (err) { threw3 = true; }
  expect(!threw3, "the oil capture must return its events: capture() threw");
  const took3 = (events3 || []).find((event) => event && event.type === "capture");
  expect(Boolean(took3), "capture() must emit the field capture: " + JSON.stringify(events3));
  expect(field.owner === "blue",
    "the field's owner byte must flip before capture() returns: got " + JSON.stringify(field.owner));
  expect(Boolean(took3) && took3.from === "red",
    "the oil event must carry the OLD owner as from: " + JSON.stringify(took3));
  const lines3 = threw3 ? [] : logLines(m3, "blue", events3, m3.round);
  expect(lines3.some((line) => /liberated/i.test(textOf(line))),
    "the capturer must read a 'We liberated' line for the field: " + JSON.stringify(lines3.map(textOf)));
  expect(field.owner === "blue",
    "the byte the oil line is built against must already be the new owner");

  // ---- arm 4: the oil throw-gate ----------------------------------------------------------
  arm = "4";
  const refusedField = refusingSite(72, "site_72", 189, 48, "facility", "red", { type: 5 });
  const m4 = board([refusedField, baku], []);
  let events4 = null;
  let threw4 = false;
  try { events4 = capture(m4, "blue", 189, 48); } catch (err) { threw4 = true; }
  expect(threw4,
    "a refused field write must make capture() throw - the oil event must die with the exception");
  expect(threw4 || !(events4 || []).some((event) => event && event.type === "capture"),
    "a failed field flip must never emit a capture event: " + JSON.stringify(events4));

  console.log(
    "pb925_capture_owner_order: flip-before-event pinned on both producers (the occupy walk + the " +
      "oil capture); a refused owner write throws and emits zero capture events - no 'We liberated' " +
      "line can outrun the byte"
  );
}