// Read ONE room's clock + round out of a store file, read-only. No server needed, no rule re-derived:
// the round and the clock column are what the shipping process wrote.
//   node pb809-room-clock.mjs <store-dir> <roomId>
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
const [store, id] = process.argv.slice(2);
if (!store || !id) { console.error("usage: node pb809-room-clock.mjs <store-dir> <roomId>"); process.exit(64); }
const db = new DatabaseSync(path.join(store, "openchq.sqlite"), { readOnly: true });
const row = db.prepare("SELECT clock, saved_at, state FROM rooms WHERE id = ?").get(id);
if (!row) { console.log(JSON.stringify({ room: id, found: false })); process.exit(3); }
let st = {};
try { st = JSON.parse(row.state) || {}; } catch { st = {}; }
console.log(JSON.stringify({
  room: id, found: true, clock: row.clock, saved_at: row.saved_at,
  round: st.match ? Number(st.match.round) : null,
  speed: st.speed ?? null,
  seats: st.seats ? { blue: st.seats.blue && st.seats.blue.kind, red: st.seats.red && st.seats.red.kind } : null,
  roomHold: st.roomHold === true, grace: st.grace ?? null,
}));
