// PB-960 - the economy buy ERA-ROSTER wire door, pinned at the wire: buyOp -> buy, over two
// funded bot wars (1918 and 1942). Manual p.27-32: unit availability is era-restricted - 1918
// sells infantry/cruiser/submarine, 1942 adds tank/carrier/aircraft (the roster contents are
// config, graded by era_roster.mjs; this node does not restate them). The shop hides the rows an
// era does not sell (shop.mjs reads the same roster), but economy.buy never checked it: a hand-made
// 1918 tank buy POST landed for -20000 while the UI hid the row (#18979). PB-960 adds the gate
// inside buy() at economy.mjs:342, right after the domain resolution and above the placement,
// money, cap and record-table tests, so a refused buy spends nothing and spawns nothing.
//
// PORT DECISION: the refusal sentence ("tank is not in this era.") is the port's own - the
// archive prints no wire sentence and the original's exe had no hand-made-POST door to close;
// the tool door's PB-523 sentence ("X is not in this era.", late.mjs:651) is the model, and the
// gate follows it. The rule (era-restricted availability) is Manual p.27-32.
//
// The fixture funds both seats through OPENCHQ_CONFIG: a copy of the config the tree itself
// resolves (configPath()), with ONLY startPool raised for 1918/1942 - rosters, prices, caps and
// every other byte are the shipped config's. The refusals must be able to LAND on the unfixed
// tree so the verify-first red carries the real deltas (#19064 item 1): the #18979 probe was
// funded (100000 -> 80000), and the natural 10b/50b pools cannot afford the tank. The env and
// the rules memo are restored in finally (run.mjs runs the nodes in one process).
//
// VERIFY-FIRST at 25b6e1f9 (the amended base, #19063): this node REDS on the unfixed tree - the
// three funded wire refusals LAND there and the red carries the live deltas (ack cash, pieceCount
// before -> after), because the door the card names did not exist yet; the six admissions are
// green on both trees. Log: /mnt/nas/host-ops/openchq/pb960/base-red-25b6e1f9.log.
//
// Scope per the amendment (#19063) and the gate contract (#19064): the WIRE DOOR only. Refused
// arms (3): 1918 + tank/aircraft/carrier over buyOp -> the era sentence, seat cash unchanged to
// the cent (live sync read), match.pieces.length unchanged (live debug read), no bought ack.
// Admitted arms (6): 1918 + infantry/cruiser/submarine and 1942 + tank/aircraft/carrier -> ok,
// cash debited exactly once by priceOf(kind), one piece with the right kind and domain. The nuke
// door (REFUSED_KINDS, :331), the tool door (late.mjs:651) and the satellite doors (satellite.mjs)
// already gate; the phantom nuke/SDI arms are dropped (#19060 census) - an arm there measures a
// door no request can walk.
//
// Arms (each failure names its own token; the pin COLLECTS every failure and throws once, so a
// mutant that reds two arms is graded on both - the battery requires the exact set):
//   (pb960-era-wire-1918-tank-refused)       funded 1918 war, op:buy -> the era sentence, cash
//   (pb960-era-wire-1918-aircraft-refused)     Δ0, pieces Δ0, no bought ack. On the unfixed tree
//   (pb960-era-wire-1918-carrier-refused)     the buy LANDS and the red carries the live deltas.
//   (pb960-era-wire-1918-infantry-admitted)  the era's own roster still buys through the same
//   (pb960-era-wire-1918-cruiser-admitted)    door: ok, ack cash = cash before - priceOf(kind)
//   (pb960-era-wire-1918-submarine-admitted)  exactly, one piece, right kind and domain, ack at
//   (pb960-era-wire-1942-tank-admitted)       the cell. The gate reads match.era, not a fixed
//   (pb960-era-wire-1942-aircraft-admitted)   set: the tank the 1918 war refuses lands in 1942
//   (pb960-era-wire-1942-carrier-admitted)    through the same door (config/game.json rosters).
//
// Mutation: web/test/mutants/pb960_economy_buy_era_door_mutants.py - M-1 disables the gate (the
// escalation's hazard: the funded refusals land), M-2 inverts it (in-era buys refuse, out-of-era
// land). Exact arm-set equality, md5 byte-identical restore, dirty=0.
//
// What breaks if this node is removed: a hand-made POST buys any unit in any era - the wire door
// is the only door, and the bar's hidden row is not a gate.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { configPath, priceOf, resetRules } from "../../server/rules.mjs";

export const name = "pb960_economy_buy_era_door";

// The domain map buy() resolves through (economy.mjs DOMAIN_BY_KIND) - the admitted arms pin the
// landed piece against it. Six kinds, six rows; era_roster.mjs grades WHICH era sells them.
const DOMAIN_OF = {
  infantry: "land", tank: "land", aircraft: "land",
  cruiser: "sea", carrier: "sea", submarine: "sea",
};

export async function run() {
  const fails = [];
  const fail = (token, message) => fails.push("(" + token + ") " + message);
  const ERA_SENTENCE = (kind) => `${kind} is not in this era.`;

  // The store is redirected first (PB-908: db.mjs resolves OPENCHQ_WEB_DATA at import) so the pin
  // never touches a real room, and the funded config rides beside it in the same temp dir.
  const dir = mkdtempSync(path.join(tmpdir(), "openchq-pb960-"));
  const cfgPath = configPath(); // the config the tree itself resolves - chains any existing env
  const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
  cfg.startPool = { ...(cfg.startPool || {}), "1918": 1000, "1942": 1000 };
  const tmpCfg = path.join(dir, "game-funded.json");
  writeFileSync(tmpCfg, JSON.stringify(cfg));
  const savedCfg = process.env.OPENCHQ_CONFIG;
  process.env.OPENCHQ_CONFIG = tmpCfg;
  resetRules(); // clear the memo so the temp config is the one every rules() read resolves
  const saved = process.env.OPENCHQ_WEB_DATA;
  process.env.OPENCHQ_WEB_DATA = dir;
  try {
    const { createLobby } = await import("../../server/lobby.mjs");
    const { loadRooms } = await import("../../server/rooms.mjs");

    const madePeer = () => {
      const sent = [];
      return { sent, send(v) { sent.push(v); }, onclose: null };
    };
    const peerA = madePeer();
    const peerB = madePeer();
    const lobby = createLobby();
    lobby.join("p960a", peerA);
    lobby.join("p960b", peerB);
    const openA = lobby.handle("p960a", { op: "bot", era: "1918", side: "blue" });
    const openB = lobby.handle("p960b", { op: "bot", era: "1942", side: "blue" });
    if (!openA || openA.ok !== true) fail("pb960-harness", "the 1918 bot war would not open: " + JSON.stringify(openA));
    if (!openB || openB.ok !== true) fail("pb960-harness", "the 1942 bot war would not open: " + JSON.stringify(openB));

    // Live reads, both from the lobby's own state - no store copy, no second source of truth:
    // the seat's cash rides the {op:"room"} frame the sync op pushes, the piece count rides the
    // debug dump, keyed by the room id the first frame carries.
    const roomIdOf = (peer) => {
      const frame = peer.sent.find((f) => f && f.op === "room" && f.room && f.room.id);
      return frame ? frame.room.id : null;
    };
    const syncCash = (user, peer) => {
      lobby.handle(user, { op: "sync" });
      const frames = peer.sent.filter((f) => f && f.op === "room" && f.room);
      const last = frames[frames.length - 1];
      return last && last.room.seat ? last.room.seat.cash : null;
    };
    const pieceCount = (roomId) => {
      const dump = roomId ? lobby.debugRoom(roomId) : null;
      return dump ? dump.pieceCount : null;
    };
    const piecesOf = (roomId) => {
      const dump = roomId ? lobby.debugRoom(roomId) : null;
      return dump && Array.isArray(dump.pieces) ? dump.pieces : [];
    };

    const roomAid = roomIdOf(peerA);
    const roomBid = roomIdOf(peerB);
    if (!roomAid) fail("pb960-harness", "the 1918 war never sent a room frame");
    if (!roomBid) fail("pb960-harness", "the 1942 war never sent a room frame");

    // Candidate cells from the opening site table (sites never move during the pin): blue cities
    // first for ground, docks and their berths first for hulls. The WIRE is the placement
    // authority - a cell that cannot take the kind answers a refusal and the walk moves on, so
    // the pin never re-implements canPlace.
    const storeRooms = loadRooms();
    const sitesOf = (era) => {
      const room = storeRooms.find((r) => r.match && r.match.era === era);
      return room && Array.isArray(room.match.sites) ? room.match.sites : [];
    };
    const candidates = (era, kind) => {
      const sites = sitesOf(era).filter((s) => s && s.owner === "blue");
      const cities = sites.filter((s) => s.kind === "city");
      const docks = sites.filter((s) => s.kind === "dock");
      const sea = DOMAIN_OF[kind] === "sea";
      const cells = [];
      const push = (x, y) => {
        if (!cells.some((c) => c.x === x && c.y === y)) cells.push({ x, y });
      };
      const order = sea ? [docks, docks.flatMap((s) => [{ x: s.x + 1, y: s.y }, { x: s.x - 1, y: s.y }, { x: s.x, y: s.y + 1 }, { x: s.x, y: s.y - 1 }]), cities]
        : [cities, docks, docks.flatMap((s) => [{ x: s.x + 1, y: s.y }, { x: s.x - 1, y: s.y }, { x: s.x, y: s.y + 1 }, { x: s.x, y: s.y - 1 }])];
      for (const group of order) for (const s of group) push(s.x, s.y);
      return cells;
    };

    if (roomAid && roomBid) {
      // ---- the refused arms: 1918 + tank / aircraft / carrier over the wire ---------------------
      const refused = [
        ["pb960-era-wire-1918-tank-refused", "tank"],
        ["pb960-era-wire-1918-aircraft-refused", "aircraft"],
        ["pb960-era-wire-1918-carrier-refused", "carrier"],
      ];
      for (const [token, kind] of refused) {
        const cashBefore = syncCash("p960a", peerA);
        const pcBefore = pieceCount(roomAid);
        const boughtBefore = peerA.sent.filter((f) => f && f.op === "bought").length;
        let eraAnswered = false;
        let landed = null;
        let lastErr = null;
        for (const cell of candidates("1918", kind)) {
          const r = lobby.handle("p960a", { op: "buy", kind, x: cell.x, y: cell.y });
          if (r && r.ok === true) { landed = { r, cell }; break; }
          if (r && r.error === ERA_SENTENCE(kind)) { eraAnswered = true; break; }
          lastErr = r && r.error;
        }
        if (landed) {
          const ack = peerA.sent.filter((f) => f && f.op === "bought").pop();
          fail(token, `a 1918 ${kind} buy LANDED at ${landed.cell.x},${landed.cell.y} - the wire door is open (cash ${cashBefore} -> ${ack ? ack.cash : "?"}, pieces ${pcBefore} -> ${pieceCount(roomAid)})`);
        } else if (!eraAnswered) {
          fail(token, `the 1918 ${kind} wire buy never answered the era sentence (last: ${JSON.stringify(lastErr)})`);
        } else {
          const cashNow = syncCash("p960a", peerA);
          const pcNow = pieceCount(roomAid);
          const boughtAfter = peerA.sent.filter((f) => f && f.op === "bought").length;
          if (cashNow !== cashBefore) fail(token, `the refused 1918 ${kind} buy moved cash: ${cashBefore} -> ${cashNow}`);
          if (pcNow !== pcBefore) fail(token, `the refused 1918 ${kind} buy spawned pieces: ${pcBefore} -> ${pcNow}`);
          if (boughtAfter !== boughtBefore) fail(token, `the refused 1918 ${kind} buy was acked as bought - something spawned`);
        }
      }

      // ---- the admitted arms: the era's own roster, through the same door -----------------------
      const admitted = [
        ["pb960-era-wire-1918-infantry-admitted", "p960a", peerA, roomAid, "1918", "infantry"],
        ["pb960-era-wire-1918-cruiser-admitted", "p960a", peerA, roomAid, "1918", "cruiser"],
        ["pb960-era-wire-1918-submarine-admitted", "p960a", peerA, roomAid, "1918", "submarine"],
        ["pb960-era-wire-1942-tank-admitted", "p960b", peerB, roomBid, "1942", "tank"],
        ["pb960-era-wire-1942-aircraft-admitted", "p960b", peerB, roomBid, "1942", "aircraft"],
        ["pb960-era-wire-1942-carrier-admitted", "p960b", peerB, roomBid, "1942", "carrier"],
      ];
      for (const [token, user, peer, roomId, era, kind] of admitted) {
        const cashBefore = syncCash(user, peer);
        const pcBefore = pieceCount(roomId);
        const boughtBefore = peer.sent.filter((f) => f && f.op === "bought").length;
        let landed = null;
        let lastErr = null;
        for (const cell of candidates(era, kind)) {
          const r = lobby.handle(user, { op: "buy", kind, x: cell.x, y: cell.y });
          if (r && r.ok === true) { landed = { r, cell }; break; }
          lastErr = r && r.error;
        }
        if (!landed) {
          fail(token, `no ${era} candidate cell admitted the ${kind} buy (last: ${JSON.stringify(lastErr)})`);
          continue;
        }
        const { cell } = landed;
        const price = priceOf(kind);
        const ack = peer.sent.filter((f) => f && f.op === "bought").pop();
        if (!ack || ack.kind !== kind) {
          fail(token, `the ${era} ${kind} buy acked as ${JSON.stringify(ack)}, not a ${kind}`);
        } else {
          if (ack.cash !== cashBefore - price) {
            fail(token, `the ack's cash: expected ${cashBefore - price}, got ${ack.cash}`);
          }
          if (!ack.at || ack.at.x !== cell.x || ack.at.y !== cell.y) {
            fail(token, `the ack's piece is at ${JSON.stringify(ack.at)}, not the cell ${cell.x},${cell.y}`);
          }
          const piece = piecesOf(roomId).find((p) => p && p.id === ack.piece);
          if (!piece) {
            fail(token, `the acked piece ${JSON.stringify(ack.piece)} is not on the board`);
          } else {
            if (piece.kind !== kind || piece.side !== "blue") {
              fail(token, `the landed piece is ${JSON.stringify({ kind: piece.kind, side: piece.side })}, not blue ${kind}`);
            }
            if (piece.domain !== DOMAIN_OF[kind]) {
              fail(token, `the landed ${kind}'s domain is ${JSON.stringify(piece.domain)}, not ${DOMAIN_OF[kind]}`);
            }
            if (piece.x !== cell.x || piece.y !== cell.y) {
              fail(token, `the landed ${kind} stands at ${piece.x},${piece.y}, not the cell ${cell.x},${cell.y}`);
            }
          }
        }
        const cashNow = syncCash(user, peer);
        const pcNow = pieceCount(roomId);
        if (cashNow !== cashBefore - price) {
          fail(token, `cash after the ${era} ${kind} buy: expected ${cashBefore - price}, got ${cashNow}`);
        }
        if (pcNow !== pcBefore + 1) {
          fail(token, `pieces after the ${era} ${kind} buy: expected ${pcBefore + 1}, got ${pcNow}`);
        }
        if (peer.sent.filter((f) => f && f.op === "bought").length !== boughtBefore + 1) {
          fail(token, `the ${era} ${kind} buy did not ack exactly once`);
        }
      }
    }
  } finally {
    if (saved === undefined) delete process.env.OPENCHQ_WEB_DATA;
    else process.env.OPENCHQ_WEB_DATA = saved;
    if (savedCfg === undefined) delete process.env.OPENCHQ_CONFIG;
    else process.env.OPENCHQ_CONFIG = savedCfg;
    resetRules(); // the next node in the same process reads the tree's own config again
    try { rmSync(dir, { recursive: true, force: true }); } catch { }
  }

  if (fails.length > 0) throw new Error("PB960_PIN FAIL: " + fails.join("; "));
  console.log("PB960_OK: the era-roster wire door refuses 1918 tank/aircraft/carrier with nothing spent or spawned and admits the in-era rosters of 1918 and 1942 - all nine arms over buyOp -> buy.");
}
