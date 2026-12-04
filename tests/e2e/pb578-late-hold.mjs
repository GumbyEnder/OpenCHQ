// PB-578 AC2: a page whose hold lands one frame late goes RED on the 4/4 helper and GREEN on 5/5.
//
// This is a fake page, not a browser: the model is the one measured live at 13208 - the page's
// `clock` is the last frame it received, a click sends the op that clock implies, the server applies
// the op after one beat, and a `{op:"sync"}` answer leaves with the state the server held when the
// request arrived. So a sync sent immediately after the click can still say "running" while the
// click's hold is on its way; the 4/4 helper reads exactly that frame and declares a start it never
// made. 5/5 waits for the first frame, settles one beat, asks a second time and requires another
// object change, so its read can only come from the post-apply state.
//
//   node tests/e2e/pb578-late-hold.mjs
//
// The 4/4 helper is INLINED here on purpose: it is the version without the settle/second sync, and a
// harness that imported it could not exist after the helper is fixed.
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { ensurePeaceClock } from "./peace-wait.mjs";

const APPLY_MS = 80;   // the server applies the click one beat after it arrives (measured lag class)
const LAT_MS = 30;     // a frame's flight time
const BEAT_MS = 250;   // the lobby's sampler

function frame(clock) {
  return { clock, peace: { active: true, units: 5000 }, note: null };
}

function fakePage() {
  const page = {
    clock: "running",           // the room the helper is asked to prove is already running
    room: frame("running"),
    server: "running",
    objVersion: 0,
    verdicts: [],
  };
  page.newRoom = (clock) => { page.objVersion += 1; page.room = frame(clock); };

  const sandbox = {
    window: {
      __chq: {
        room: () => page.room,
        send: (message) => {
          if (message && message.op === "sync") {
            // Captured NOW, delivered after its flight: the frame carries the pre-apply state.
            const seen = page.server;
            setTimeout(() => page.newRoom(seen), LAT_MS);
          }
        },
      },
    },
    document: { querySelector: () => null },
    setTimeout,
    Date,
  };
  const ctx = vm.createContext(sandbox);

  page.evaluate = async (fn) => vm.runInContext("(" + String(fn) + ")()", ctx);
  page.click = async () => {
    const op = page.room.clock === "running" ? "hold" : "run";
    setTimeout(() => {
      page.server = op === "hold" ? "held" : "running";
      setTimeout(() => page.newRoom(page.server), LAT_MS);
    }, APPLY_MS);
  };
  page.waitForFunction = async (fn, arg, options = {}) => {
    const timeout = options.timeout || 6000;
    const started = Date.now();
    for (;;) {
      if (vm.runInContext("(" + String(fn) + ")()", ctx)) return true;
      if (Date.now() - started > timeout) throw new Error("waitForFunction timed out");
      await new Promise((resolve) => setTimeout(resolve, options.polling || 20));
    }
  };
  return page;
}

// The 4/4 helper, verbatim in shape: click, one sync, wait for any object change, read.
async function fourOfFour(page, { tries = 4, frameTimeout = 2000 } = {}) {
  let toggles = 0;
  for (let i = 1; i <= tries; i += 1) {
    await page.evaluate(() => { window.__clockProbe = window.__chq.room() || null; });
    await page.click("#clockBtn");
    await page.evaluate(() => window.__chq.send({ op: "sync" }));
    try {
      await page.waitForFunction(() => {
        const cur = window.__chq.room();
        return Boolean(cur) && cur !== window.__clockProbe;
      }, null, { timeout: frameTimeout, polling: 20 });
    } catch { /* the read below says what the page holds */ }
    const clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
    toggles = i;
    if (clock === "running") return { running: true, clock, toggles };
  }
  return { running: false, toggles };
}

function eq(message, actual, expected) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error("pb578: " + message + ": " + a + " !== " + b);
}

export async function run() {
  // 1. the 4/4 helper on a room that is already running, with the hold one beat late.
  const oldPage = fakePage();
  const oldVerdict = await fourOfFour(oldPage);
  eq("the 4/4 helper claims the start", oldVerdict.running, true);
  // The click it read past was a HOLD; one beaten later the room is held. That is the false pass.
  await new Promise((resolve) => setTimeout(resolve, APPLY_MS + LAT_MS + 40));
  eq("...while the room the click left is HELD - a false pass, the defect this card closes",
    oldPage.server, "held");
  console.log("PASS 4/4 helper: verdict running=" + oldVerdict.running + " while room=" + oldPage.server);

  // 2. the same page, the 5/5 helper: it must not stop on the pre-apply frame.
  const newPage = fakePage();
  const verdict = await ensurePeaceClock(newPage, { tries: 4, frameTimeout: 2000 });
  eq("the 5/5 helper ends running", verdict.running, true);
  eq("...and the room is running, not held", newPage.server, "running");
  if (!(verdict.toggles >= 2)) throw new Error("pb578: 5/5 needed a second toggle to see the hold, got " + verdict.toggles);
  await new Promise((resolve) => setTimeout(resolve, APPLY_MS + LAT_MS + 40));
  eq("...and it is still running one beat later", newPage.server, "running");
  console.log("PASS 5/5 helper: verdict running=" + verdict.running + " toggles=" + verdict.toggles
    + " server=" + newPage.server);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await run().then(() => console.log("PB578_LATE_HOLD_OK"), (error) => {
    console.error("PB578_LATE_HOLD_FAIL " + (error && error.message ? error.message : error));
    process.exit(1);
  });
}
