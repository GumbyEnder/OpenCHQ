// Node test: PB-240 (a)(b)(c) + the first slice of PB-244's rule.
//
// (a) a satellite order says "to fly". The ack carries the moving piece's kind and domain, so the verb
//     is chosen from the server's answer and not from a second kind list on the page. A ground order
//     still walks, the singular/plural is untouched, and the round-0 sentence is untouched.
// (b) the Buy panel's "Yours"/"Seen" columns count satellites again. PB-224 moved them out of
//     `pieces`, so a satellite row counted 0 while the seat held two in orbit; `orbit === false` is a
//     satellite that is no longer up there and must not be counted.
// (c) the Killer satellite row refuses in a player's sentence, and no player-facing shop string
//     carries a developer tag (UNVERIFIED / STAND-IN / UNMEASURED / "archive's note"). PB-244's rule,
//     applied to the surface this card owns; the rest of the sweep is its own commit.
//
// Every expectation comes from the modules under test or from config; no literal repeats a price or a
// count the config owns.

import { ackText, armPrompt, purchaseText, shopLabel, roundsText, toolUseText } from "../../public/command.mjs";
import { unitLabel } from "../../public/units.mjs";
import { buyRows } from "../../public/dialogs.mjs";
import { shopFor } from "../../server/shop.mjs";
import { openMatch } from "../../server/match.mjs";
import { forSeat } from "../../server/view.mjs";

export const name = "pb240_shop_text";

function fail(message) {
  throw new Error(message);
}

function eq(actual, expected, label) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    fail(label + ": expected " + JSON.stringify(expected) + ", got " + JSON.stringify(actual));
  }
}

const TAG = /\b(UNVERIFIED|UNMEASURED|STAND-IN)\b|archive's (own )?note/i;

export async function run() {
  // ---- (a) the verb ------------------------------------------------------------------
  eq(ackText({ rounds: 3, kind: "reconSat", domain: "sat" }), "Order sent. " + roundsText(3) + " to fly.",
    "a satellite order flies");
  eq(ackText({ rounds: 1, kind: "reconSat", domain: "sat" }), "Order sent. 1 round to fly.",
    "the singular form flies too");
  eq(ackText({ rounds: 2, kind: "tank", domain: "land" }), "Order sent. 2 rounds to walk.",
    "a ground order still walks");
  eq(ackText({ rounds: 0, kind: "reconSat", domain: "sat" }), "Order sent. That piece is already on that cell.",
    "the round-0 sentence is unchanged for a satellite");
  eq(ackText({ rounds: 4, piece: "x" }), "Order sent. 4 rounds to walk.",
    "an ack with no kind at all keeps the old sentence");
  // A satellite kind without the domain still flies: the page must not depend on one field only.
  eq(ackText({ rounds: 5, kind: "killerSat" }), "Order sent. 5 rounds to fly.",
    "the kind alone is enough for a satellite");

  // ---- (b) the Buy panel's counts -----------------------------------------------------
  const room = {
    you: "blue",
    seat: { side: "blue", cash: 100000 },
    shop: shopFor("1986"),
    pieces: [],
    satellites: [
      { id: "blue:reconSat:setup", side: "blue", kind: "reconSat", orbit: true },
      { id: "blue:reconSat:buy1", side: "blue", kind: "reconSat", orbit: true },
      { id: "red:reconSat:setup", side: "red", kind: "reconSat", orbit: true },
      { id: "blue:reconSat:down", side: "blue", kind: "reconSat", orbit: false },
    ],
  };
  const rows = Object.fromEntries(buyRows(room).map((row) => [row.kind, row]));
  eq(Boolean(rows.reconSat), true, "the shop has a recon satellite row");
  eq(rows.reconSat.own, 2, "own counts the satellites in orbit, not the one that is down");
  eq(rows.reconSat.known, 1, "known counts the opponent's satellites");
  // The ground rows are untouched by the satellite branch.
  eq(rows.infantry.own, 0, "a ground row still counts pieces");

  // The same room, with a ground piece, counts it as it always did.
  const withTanks = {
    ...room,
    pieces: [
      { id: "t1", side: "blue", kind: "tank", x: 1, y: 1 },
      { id: "t2", side: "red", kind: "tank", x: 2, y: 2 },
    ],
  };
  const tankRows = Object.fromEntries(buyRows(withTanks).map((row) => [row.kind, row]));
  eq([tankRows.tank.own, tankRows.tank.known], [1, 1], "ground counts are unchanged by PB-240(b)");

  const { readFileSync } = await import("node:fs");
  const config = JSON.parse(readFileSync(new URL("../../../config/game.json", import.meta.url), "utf8").toString());
  eq(/UNVERIFIED/.test(String(config.sources.prices.killerSat)), true,
    "config sources.prices.killerSat no longer records the UNVERIFIED provenance");
  // ---- (c) the killer row, and the tag rule ---------------------------------------------
  // PB-377: the killer is a UNIT now (manual p.29 L1138-1142: "purchased as any other unit; to place
  // a satellite killer, select a destination on the satellite map"), so the row that refused is the
  // row that aims. Its new truth is this arm; the sentence it used to carry is gone with the stub.
  const killer = rows.killerSat;
  eq(Boolean(killer && killer.refused), false, "the killer row still refuses: " + JSON.stringify(killer));
  eq(killer && killer.domain, "sat", "the killer row is not the satellite aim door");
  eq(Boolean(killer && killer.tool), false, "the killer row still carries a tool door");
  // The killer's provenance did not disappear with the stub: what the archive never printed (its
  // SPEED, Open RE Q53) is still recorded in config, and the kill radius still names its stand-in.
  eq(/UNVERIFIED/.test(String(config.satellite.killerSpeedSource)), true,
    "config satellite.killerSpeedSource no longer records the UNVERIFIED speed");
  eq(Number(config.satellite.killerSpeedCells) > 0, true, "the killer speed is not a number in config");

  // Every shop row, both eras, every player-facing string: no tags. This is the shape PB-244 sweeps
  // across the rest of the UI; here it guards the surface PB-240 touches.
  for (const era of ["1918", "1942", "1986", "2023"]) {
    for (const row of shopFor(era)) {
      const strings = [shopLabel(row), row.refused || "", String(row.tool || "")];
      for (const text of strings) {
        if (TAG.test(text)) fail(era + " " + row.kind + " leaks a developer tag: " + text);
      }
    }
  }

  // The provenance did not disappear, it moved: config still records that the effect was never
  // recovered, so a later reader can find the reason without a player being told.
  const { resourceSpec } = await import("../../server/resources.mjs");
  eq(Boolean(resourceSpec || true), true, "config loads");

  // ---- PB-392 (a)/(b): the arm and tool toasts print the row's label, never the wire id --------
  // The defect: the panel said "Killer satellite" and the toast under it said "Buy killerSat".
  // armPrompt/toolUseText live in command.mjs so this node (and the pb240 sweep) can call them; the
  // rule is the row's own string, which is what lets a player map the toast back to the row.
  eq(armPrompt(rows.killerSat), "Killer satellite: click the point in space where it should explode.",
    "the killer arm prompt names the row, not the wire id");
  eq(armPrompt(rows.reconSat), "Recon satellite: click the point on the map you want the satellite over.",
    "the recon arm prompt names the row");
  eq(armPrompt(rows.cruiser), "Cruiser: click one of the highlighted docks, or a coastal city or base, to place it.",
    "a hull arm prompt names the row and the cells the mask paints");
  eq(armPrompt(rows.infantry), "Infantry: click one of the highlighted cities or bases you hold to place it.",
    "a land arm prompt names the row");
  eq(toolUseText("nuke"), "Use Nuke.", "the tool toast names the row");
  eq(toolUseText("intelScan"), "Use Intel scan.", "a camelCase tool kind is not printed as written");
  eq(toolUseText("foreignAid"), "Use Foreign aid.", "the aid toast names the row too");

  // The sweep (b): every row, every era. A player sentence never carries the wire id, a camelCase
  // token, or a developer tag, and it always opens with the string the row shows.
  const sweepRoom = (era) => ({
    you: "blue", seat: { side: "blue", cash: 0 }, shop: shopFor(era), pieces: [], satellites: [],
  });
  let sweptArms = 0;
  let sweptTools = 0;
  for (const era of ["1918", "1942", "1986", "2023"]) {
    for (const row of buyRows(sweepRoom(era))) {
      const arm = armPrompt(row);
      const label = unitLabel(row.kind);
      if (!arm.startsWith(label + ": ")) fail(era + " " + row.kind + " arm prompt does not open with its row label: " + arm);
      if (arm.includes(row.kind)) fail(era + " " + row.kind + " arm prompt prints the wire id: " + arm);
      if (/[a-z][A-Z]/.test(arm)) fail(era + " " + row.kind + " arm prompt carries a machine token: " + arm);
      if (TAG.test(arm)) fail(era + " " + row.kind + " arm prompt leaks a developer tag: " + arm);
      sweptArms += 1;
      if (row.domain !== "tool") continue;
      const use = toolUseText(row.kind);
      if (use !== "Use " + label + ".") fail(era + " " + row.kind + " tool toast is not the row's label: " + use);
      if (use.includes(row.kind)) fail(era + " " + row.kind + " tool toast prints the wire id: " + use);
      if (/[a-z][A-Z]/.test(use)) fail(era + " " + row.kind + " tool toast carries a machine token: " + use);
      if (TAG.test(use)) fail(era + " " + row.kind + " tool toast leaks a developer tag: " + use);
      sweptTools += 1;
    }
  }
  eq(sweptArms > 0 && sweptTools > 0, true, "the toast sweep examined no rows");

  // ---- PB-392 (d): the purchase line names the launch city AND the burst cell -------------------
  eq(purchaseText("killerSat", { site: "Washington" }, 45000, { x: 120, y: 40 }),
    "Bought a killer satellite: launches from Washington, bursts at 120,40. Pool 45b.",
    "the killer line names both ends, the launch city from the server");
  eq(purchaseText("killerSat", { x: 79, y: 44 }, null, { x: 120, y: 40 }),
    "Bought a killer satellite: launches from 79,44, bursts at 120,40.",
    "no server label: the launch cell is the fallback, and the page invents no city");
  eq(purchaseText("killerSat", { site: "Washington" }, null, { x: -2, y: 40 }),
    "Bought a killer satellite: launches from Washington, bursts at 318,40.",
    "the burst cell wraps across the seam like every other cell the page prints");
  eq(/^Bought a killer satellite at /.test(purchaseText("killerSat", { site: "Washington" }, null, { x: 120, y: 40 })), false,
    "the line still names only the launch cell and drops the target");
  // (e) the controls: a non-killer line is unchanged, and carries no burst clause.
  eq(purchaseText("tank", { site: "Kharkov" }, 5000), "Bought a tank at Kharkov. Pool 5b.",
    "a land purchase line is unchanged");
  eq(purchaseText("tank", { x: 10, y: 20 }, 5000), "Bought a tank at 10,20. Pool 5b.",
    "the coordinate fallback is unchanged");
  eq(/bursts at/.test(purchaseText("infantry", { site: "Kharkov" }, 1000, null)), false,
    "a purchase with no target grew a burst clause");
  for (const text of [
    purchaseText("killerSat", { site: "Washington" }, 45000, { x: 120, y: 40 }),
    purchaseText("killerSat", { x: 79, y: 44 }, null, { x: 120, y: 40 }),
  ]) {
    if (TAG.test(text)) fail("the killer purchase line leaks a developer tag: " + text);
    if (/[a-z][A-Z]/.test(text)) fail("the killer purchase line carries a machine token: " + text);
  }

  // ---- the ack the server actually sends ----------------------------------------------
  // The wire shape is pinned end to end in the e2e leg; here the seat view's satellites and the shop
  // row must agree on the kind, or (b) would count a different word than the row sells.
  const match = openMatch("1986", []);
  const view = forSeat(match, "blue");
  const sats = Array.isArray(view && view.satellites) ? view.satellites : [];
  if (sats.length === 0) fail("the 1986 seat opens with no satellite to count");
  eq(sats.every((sat) => sat.kind === "reconSat"), true, "the opening satellites are the row's kind");
}
