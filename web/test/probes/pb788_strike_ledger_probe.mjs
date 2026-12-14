#!/usr/bin/env node
// PB-788 probe: what the red air strike actually does to the PB-693 pair, round by round.
//
// Opens the 1942 room through PB-650's seed door at a seed you name (default 32), orders the same
// blue tank at 178,23, and prints for each round: the pair's cells/strengths/fighting, every piece
// carrying a pending order on the red side, and the blue seat's whole log slice for that round.
//
// Usage: node web/test/probes/pb788_strike_ledger_probe.mjs [seed=32] [noAir=0]
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const argv = process.argv.slice(2);
const seed = argv[0] !== undefined ? Number(argv[0]) : 32;
const noAir = argv[1] === "1";

const cfgDir = mkdtempSync(path.join(tmpdir(), "openchq-pb788-probe-cfg-"));
const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb788-probe-data-"));
const cfg = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
cfg.peace = { ...(cfg.peace || {}), mandatoryUnits: {} };
const cfgFile = path.join(cfgDir, "game.json");
writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

process.env.OPENCHQ_CONFIG = cfgFile;
process.env.OPENCHQ_WEB_DATA = dataDir;
process.env.OPENCHQ_DEBUG = "1";

const { resetRules, combatRules } = await import("../../server/rules.mjs");
resetRules();
const { createLobby } = await import("../../server/lobby.mjs");
const gate = createLobby();
const user = "pb788_probe";
const frameBox = [];
gate.join(user, { send(m) { frameBox.push(m); }, close() {}, onclose: null }, { test: true });
const opened = gate.handle(user, { op: "bot", era: "1942", side: "blue", seed, ...(noAir ? { noAir: true } : {}) });
console.log("open:", JSON.stringify(opened));
gate.handle(user, { op: "fullframes", on: true });
const rooms = frameBox.filter((m) => m && m.op === "room" && m.room);
const roomId = rooms[rooms.length - 1].room.id;
gate.handle(user, { op: "resume_war" });
const speed = gate.handle(user, { op: "speed", speed: 6 });
gate.handle(user, { op: "run" });
const roundMs = Math.max(140, Math.round(Number(speed.roundSeconds || 0.5) * 1000));
let stamp = Date.now() + 1000;
const tick = () => { stamp += roundMs; gate.tickRooms(stamp); };

const dbg0 = gate.debugRoom(roomId);
const aircraft0 = (dbg0.pieces || []).filter((p) => String(p.kind) === "aircraft");
console.log("aircraft at open:", aircraft0.length,
  "blue", aircraft0.filter((p) => p.side === "blue").length,
  "red", aircraft0.filter((p) => p.side === "red").length);
console.log("pair at open:", JSON.stringify((dbg0.pieces || [])
  .filter((p) => p.id === "blue:open:tank:27" || p.id === "red:open:tank:2")
  .map((p) => ({ id: p.id, x: p.x, y: p.y, strength: p.strength }))));

const ordered = gate.handle(user, { op: "order", piece: "blue:open:tank:27", x: 178, y: 23 });
console.log("order:", JSON.stringify(ordered));

const cell = Number(combatRules().damageMatrix[2][2]);
console.log("matrix tank->tank:", cell, "shotEveryRounds:", combatRules().shotEveryRounds);

for (let i = 0; i < 8; i += 1) {
  tick();
  const now = gate.debugRoom(roomId);
  if (!now) { console.log("room vanished at", i); break; }
  const b = (now.pieces || []).find((p) => p.id === "blue:open:tank:27");
  const r = (now.pieces || []).find((p) => p.id === "red:open:tank:2");
  const redOrdered = (now.pieces || []).filter((p) => p.side === "red" && p.order
    && Number(p.order.mode) !== 0).map((p) => ({ id: p.id, kind: p.kind, x: p.x, y: p.y, mode: p.order.mode }));
  const log = Array.isArray(now.log && now.log.blue) ? now.log.blue : [];
  const rlog = Array.isArray(now.log && now.log.red) ? now.log.red : [];
  console.log("\n--- round", now.round, "over:", Boolean(now.over));
  console.log("blue:", JSON.stringify(b && { x: b.x, y: b.y, s: b.strength, fighting: b.fighting }));
  console.log("red :", JSON.stringify(r && { x: r.x, y: r.y, s: r.strength, fighting: r.fighting }));
  console.log("red pending:", JSON.stringify(redOrdered).slice(0, 600));
  const evs = (now.pendingEvents || []).filter((e) => e && Number(e.round) === Number(now.round));
  for (const e of evs) console.log("  ev:", JSON.stringify(e).slice(0, 400));
  for (const line of log) {
    if (Number(line.round) === Number(now.round)) console.log("  log:", JSON.stringify(line));
  }
  for (const line of rlog) {
    if (Number(line.round) === Number(now.round) && true) console.log("  rlog:", JSON.stringify(line));
  }
  console.log("  redloglen:", rlog.length);
  console.log("  red planes:", JSON.stringify((now.pieces||[]).filter((p)=>p.side==="red"&&p.kind==="aircraft").map((p)=>({id:p.id,x:p.x,y:p.y,shots:p.shots,lastShotRound:p.lastShotRound})).slice(0,10)));
}
rmSync(cfgDir, { recursive: true, force: true });
rmSync(dataDir, { recursive: true, force: true });
