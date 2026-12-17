// PB-846 page leg: Show Destinations — the manual's other display command, at peace AND at war.
//
// The manual (p.21): "press Show Destinations or hold the cursor over the unit in question...";
// p.12: "You can only see the first three moves of an enemy unit"; p.31: "select it twice, then
// select its destination" — the peacetime gesture PB-843 ships. This leg drives the same wire op
// directly (`{ op: "destination", piece, to }`), the way pb272 drives orders, because the leg
// grades the layer, not the gesture.
//
// Two rooms on one server:
//   - the WAR arm in 1942 (pb272's own era): own units hold real `path`s, the layer draws them,
//     and the enemy route cap is sampled where enemy paths exist;
//   - the PEACE arm in 1986 (COLD_WAR_ERAS, peace.mjs:49 — the only eras that open at peace): own
//     ground units hold starting destinations (the owner-only `destination` slice, view.mjs:451),
//     the layer draws intent segments, the hover falls back to the same field, and no enemy piece
//     carries a destination on the wire.
//
// What this leg measures on a real page, a real socket and a real server:
//   1. the strip carries a Destinations row, OFF on first load, tooltip names the key;
//   2. war: 3 own units with real orders -> `v` draws exactly 3 lines; a 4th orderable own unit
//      with no order draws none; the row's pressed state follows the key; the lines survive zoom;
//      the row turns it off again;
//   3. war: hovering an ordered own unit draws its route (blink poll, 5 s cap); a handed-over red
//      seat orders a VISIBLE enemy whose server-sliced route (<= 3 steps) lands on blue's wire and
//      draws on hover; hidden enemy pieces carry 0 route or destination entries on the wire;
//   4. peace: 3 own ground units given starting destinations -> `v` draws exactly 3 lines; the 4th
//      shows none; hovering one for ~1 s draws its destination; no enemy piece carries a
//      destination (owner-only wire, AC 4); the lines survive zoom;
//   5. the peace lines hold at 1024x768 as well as 1280x800; 0 page errors.
//
// Port choices on the record (card caveat): the key is `v` — the original's key is UNVERIFIED and
// the DOSBox check is owed; Ctrl+V remains the oil alternate (its branch returns first). The path
// style is the layer's existing casing+ink line with the filled end marker — the manual's "line".
//
//   node tests/e2e/pb846-show-destinations.mjs                  # starts its own server from this tree
//   node tests/e2e/pb846-show-destinations.mjs --url=<base>     # a running server
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");
const argOf = (name, fallback = "") => {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const GIVEN = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
const OUT = evidenceDir("pb846-show-destinations", argOf("out"));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const evidence = [];
let failed = 0;
function mark(label, ok, detail) {
  if (!ok) failed += 1;
  evidence.push({ label, ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + label + (detail === undefined ? "" : " — " + detail));
}
// A disclosure: recorded, never counted as a pass. Used where the live frame cannot sample the arm.
function note(label, detail) {
  evidence.push({ label, ok: null, detail });
  console.log("NOTE " + label + (detail === undefined ? "" : " — " + detail));
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

const paint = (page) => page.evaluate(() => window.__chq.paintReport());
const stateOf = (page) => page.evaluate(() => window.__chq.state());
const routesOf = (page) => page.evaluate(() => ({ ...((window.__chq.room() || {}).routes || {}) }));

// The pb272 order loop, kept verbatim in shape: far-ish targets, one op per try, and the route's
// arrival on the wire as the proof the server took it.
const ORDER_TRIES = [[5, 0], [-5, 0], [0, 5], [0, -5], [4, 3], [3, 4], [-4, 3], [3, -4],
  [2, 0], [-2, 0], [0, 2], [0, -2], [1, 0], [-1, 0], [0, 1], [0, -1]];

async function main() {
  const { chromium } = await loadPlaywright();
  let child = null;
  let BASE = GIVEN;
  if (!BASE) {
    const port = await freePort();
    const dataDir = mkdtempSync(path.join(tmpdir(), "openchq-pb846-"));
    child = spawn(process.execPath, ["web/server/main.mjs"], {
      cwd: root,
      env: { ...process.env, OPENCHQ_WEB_HOST: "127.0.0.1", OPENCHQ_WEB_PORT: String(port), OPENCHQ_WEB_DATA: dataDir },
      stdio: ["ignore", "pipe", "pipe"],
    });
    BASE = "http://127.0.0.1:" + port;
    const started = Date.now();
    while (Date.now() - started < 25000) {
      try {
        const res = await fetch(BASE + "/api/version");
        if (res.ok) break;
      } catch { /* still booting */ }
      await sleep(150);
    }
    mark("a local server answers", true, BASE);
  } else {
    mark("using the given host", true, BASE);
  }

  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  const pageErrors = [];

  async function launchRoom(page, era, user) {
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    await page.fill("#register input[name=username]", user);
    await page.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 30000 });
    await page.selectOption('#launch select[name="era"]', era);
    await page.selectOption('#launch select[name="side"]', "blue");
    await page.click('#launch button[type=submit]');
    await page.waitForFunction(() => window.__chq.room() && window.__chq.room().red && window.__chq.room().red.kind === "bot",
      null, { timeout: 30000, polling: 100 });
  }

  try {
    // ---- the WAR arm: 1942, pb272's own era ---------------------------------------------------
    const contextA = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageA = await contextA.newPage();
    pageA.on("pageerror", (err) => pageErrors.push(String(err)));
    await launchRoom(pageA, "1942", "e2e-pb846a-" + Date.now().toString(36).slice(-6));
    mark("a 1942 human-vs-bot room is open", await pageA.evaluate(() => String(window.__chq.room().era) === "1942"),
      "era read from the room frame");

    const rows = await pageA.evaluate(() => {
      const el = document.getElementById("showDestinationsBtn");
      return el ? { text: (el.textContent || "").trim(), title: el.title || "", pressed: el.getAttribute("aria-pressed") } : null;
    });
    mark("the strip carries a Destinations row", Boolean(rows) && /destination/i.test(rows.text), JSON.stringify(rows));
    mark("Show Destinations is OFF on first load and says so", Boolean(rows) && rows.pressed === "false",
      rows ? "aria-pressed=" + rows.pressed : "no row");
    mark("the Destinations tooltip names the key and both views", Boolean(rows) && /\(V\)/.test(rows.title) && /zoom/i.test(rows.title),
      rows && rows.title);

    const planned = await pageA.evaluate(async (tries) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const room = window.__chq.room();
      const you = String(room.you);
      const orderable = (room.pieces || []).filter((p) => String(p.side) === you && p.domain !== "air" && p.orbit !== false);
      const out = [];
      for (const piece of orderable) {
        if (out.length >= 3) break;
        for (const [dx, dy] of tries) {
          const to = { x: piece.x + dx, y: piece.y + dy };
          if (to.x < 0 || to.y < 0) continue;
          window.__chq.send({ op: "order", piece: piece.id, to });
          await wait(260);
          const routes = (window.__chq.room() || {}).routes || {};
          if (Array.isArray(routes[piece.id]) && routes[piece.id].length) {
            out.push({ id: piece.id, from: { x: piece.x, y: piece.y }, to, steps: routes[piece.id].length });
            break;
          }
        }
      }
      return { orderable: orderable.length, ordered: out };
    }, ORDER_TRIES);
    mark("three own units hold real orders from the server", planned.ordered.length >= 3,
      planned.ordered.length + " of " + planned.orderable + " orderable own pieces: " + JSON.stringify(planned.ordered.map((o) => o.id)));
    mark("a 4th own unit exists and holds no order", planned.orderable >= planned.ordered.length + 1,
      planned.orderable + " orderable, " + planned.ordered.length + " ordered — the rest draw no line");

    await sleep(300);
    const offReport = await paint(pageA);
    const offState = await stateOf(pageA);
    mark("with the toggle off the painter draws none of those lines", offReport.pending === 0 && offState.showDestinations === false,
      "pending=" + offReport.pending + " showDestinations=" + offState.showDestinations);
    mark("the units themselves are still drawn", Number(offReport.pieces) > 0, "pieces=" + offReport.pieces);

    await pageA.mouse.click(640, 400); // focus the board, away from any field
    await pageA.keyboard.press("v");
    await sleep(350);
    const onReport = await paint(pageA);
    const onState = await stateOf(pageA);
    mark("`v` turns Show Destinations on", onState.showDestinations === true, "state.showDestinations=" + onState.showDestinations);
    mark("`v` draws one line per own unit with an order (war arm)", onReport.pending === planned.ordered.length,
      "pending=" + onReport.pending + ", own units with an order=" + planned.ordered.length);
    const rowPressed = await pageA.evaluate(() => document.getElementById("showDestinationsBtn").getAttribute("aria-pressed"));
    mark("the row's pressed state follows the key", rowPressed === "true", "aria-pressed=" + rowPressed);
    await pageA.screenshot({ path: path.join(OUT, "pb846-war-lines-1280x800.png") });

    // The zoom arm: the manual's own sentence is "this works in zoom as well".
    if (planned.ordered.length) {
      const focus = planned.ordered[0];
      const at = await pageA.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), { x: focus.from.x, y: focus.from.y });
      await pageA.mouse.click(at.x, at.y);
      await sleep(250);
      if (await pageA.$("#camFollow")) await pageA.click("#camFollow");
      for (let i = 0; i < 6; i++) {
        await pageA.keyboard.press("+");
        await sleep(90);
      }
      await sleep(300);
      const zoomed = await paint(pageA);
      mark("the lines survive the zoom (the manual says the key works in zoom as well)", zoomed.pending === planned.ordered.length,
        "pending=" + zoomed.pending + " at the zoomed view");
      await pageA.screenshot({ path: path.join(OUT, "pb846-war-zoom-1280x800.png") });
      // Zoom back out to the whole world before the hover arms: at 6x with the camera following
      // another unit, a far piece maps OFF-canvas, the pointer never lands on its badge, and the
      // hover reads the stale pointer's piece instead (the +/- pair is app.js:2277-2278).
      for (let i = 0; i < 6; i++) {
        await pageA.keyboard.press("-");
        await sleep(90);
      }
      await sleep(300);
    } else {
      mark("the lines survive the zoom", false, "no ordered unit to focus");
    }

    await pageA.click("#showDestinationsBtn");
    await sleep(300);
    const rowOff = await paint(pageA);
    mark("the row turns it off again and draws nothing", rowOff.pending === 0, "pending=" + rowOff.pending);

    // Hover: one ordered own unit's route.
    const hoverArm = await pageA.evaluate(() => {
      const room = window.__chq.room();
      const you = String(room.you);
      const routes = room.routes || {};
      const own = (room.pieces || []).find((p) => String(p.side) === you && Array.isArray(routes[p.id]) && routes[p.id].length);
      return own ? { id: own.id, x: own.x, y: own.y, steps: routes[own.id].length } : null;
    });
    if (hoverArm) {
      const at = await pageA.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), hoverArm);
      await pageA.mouse.move(at.x, at.y);
      // The hover line draws only while the blink is ON (BLINK_MS = 250, unitpath.mjs:19-20; the
      // dark phase draws neither line nor caption, render.mjs:2642-2645), so one fixed dwell
      // samples the blink at random — frodo saw hoverPath=0 red 3 of 4 runs at e736959 (rows
      // 17229/17231). Poll the paint report to a 5 s cap instead, re-aiming at the piece's cell
      // each pass: a wartime unit walks between samples and the pointer must stay on it.
      let hoverReport = { hoverPath: 0 };
      const hoverUntil = Date.now() + 5000;
      while (Date.now() < hoverUntil) {
        const spot = await pageA.evaluate((id) => {
          const room = window.__chq.room();
          const piece = (room.pieces || []).find((q) => q.id === id);
          return piece ? window.__chq.cellToScreen(piece.x, piece.y) : null;
        }, hoverArm.id);
        if (spot) await pageA.mouse.move(spot.x, spot.y);
        hoverReport = await paint(pageA);
        if (hoverReport.hoverPath > 0) break;
        await sleep(120);
      }
      mark("hovering an own unit with an order draws its route", hoverReport.hoverPath > 0,
        "hoverPath=" + hoverReport.hoverPath + " for " + hoverArm.id + " (" + hoverArm.steps + " steps)");
    } else {
      mark("hovering an own unit with an order draws its route", false, "no own unit held a route to hover");
    }

    // ---- AC3/AC5 (row 17216 item 1): a VISIBLE enemy that holds a route, on a real wire ----------
    // The cap arm below used to degrade to a NOTE when the frame carried no enemy route, and a NOTE
    // is a disclosure, never a pass. So this arm puts one there for certain: the red seat is handed
    // to a second operator (window.__chq.soloToTwo -> { op: "solo_to_two" }, lobby.mjs:3168 — PB-584's
    // seat transfer on the SAME war), that operator clicks the handover card's "Accept"
    // (app.js:2537), and then orders a red piece blue can already see. What lands on blue's wire is
    // the server's slice (view.mjs:105), pinned server-side by web/test/nodes/sight.mjs: "an enemy
    // route is cut to its first enemyRouteSteps steps" (sight.mjs:90-111 — a five-step red:marcher
    // route arrives as three).
    const seatC = "e2e-pb846c-" + Date.now().toString(36).slice(-5);
    const contextC = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageC = await contextC.newPage();
    pageC.on("pageerror", (err) => pageErrors.push(String(err)));
    await pageC.goto(BASE, { waitUntil: "domcontentloaded" });
    await pageC.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 30000 });
    await pageC.fill("#register input[name=username]", seatC);
    await pageC.fill("#register input[name=password]", "pw-" + Math.random().toString(36).slice(2, 12));
    await pageC.click("#register button[type=submit]");
    await pageC.waitForSelector("#play:not(.hidden)", { timeout: 30000 });

    await pageA.evaluate((user) => window.__chq.soloToTwo(user), seatC);
    // the handover card renders on seatC's lobby; its button text is exactly "Accept" (app.js:2537)
    await pageC.waitForFunction(() => {
      const yes = [...document.querySelectorAll("button")].find((b) => (b.textContent || "").trim() === "Accept");
      if (!yes) return false;
      yes.click();
      return true;
    }, null, { timeout: 15000 });
    // seatC now holds the red side of the SAME war: its frame lists red's pieces
    await pageC.waitForFunction(() => {
      const room = window.__chq.room();
      return Boolean(room && (room.pieces || []).some((p) => String(p.side) === "red"));
    }, null, { timeout: 15000 });

    // the visible red piece nearest a blue piece (air excluded, as everywhere in this leg) — the
    // nearest pair is the one most likely to stay in sight while it walks; if the fog hides every
    // red piece for now, poll: the bot's war puts them in sight
    let target = null;
    const sightUntil = Date.now() + 10000;
    while (Date.now() < sightUntil) {
      target = await pageA.evaluate(() => {
        const room = window.__chq.room();
        const you = String(room.you);
        const mine = (room.pieces || []).filter((p) => String(p.side) === you);
        const foes = (room.pieces || []).filter((p) => String(p.side) !== you && p.domain !== "air");
        let best = null;
        for (const foe of foes) {
          for (const own of mine) {
            const gap = Math.max(Math.abs(foe.x - own.x), Math.abs(foe.y - own.y));
            if (!best || gap < best.gap) best = { id: foe.id, gap, bx: own.x, by: own.y };
          }
        }
        return best;
      });
      if (target) break;
      await sleep(400);
    }

    // seatC orders it toward the nearest blue piece; the route's arrival on seatC's OWN wire is the
    // proof the server took the order (this leg's own order-loop idiom, :153-176)
    const ordered = target
      ? await pageC.evaluate(async (t) => {
          const wait = (ms) => new Promise((r) => setTimeout(r, ms));
          const room = window.__chq.room();
          const piece = (room.pieces || []).find((p) => p.id === t.id);
          if (!piece) return { error: "the handed-over seat does not hold " + t.id };
          const sx = Math.sign(t.bx - piece.x);
          const sy = Math.sign(t.by - piece.y);
          const k = Math.max(1, Math.min(4, t.gap - 1));
          const tries = [[sx * k, sy * k], [sx * 3, sy * 3], [4, 0], [-4, 0], [0, 4], [0, -4], [2, 2], [-2, 2], [2, -2], [-2, -2], [1, 0], [-1, 0], [0, 1], [0, -1]];
          for (const [dx, dy] of tries) {
            if (!dx && !dy) continue;
            const to = { x: piece.x + dx, y: piece.y + dy };
            if (to.x < 0 || to.y < 0) continue;
            window.__chq.send({ op: "order", piece: piece.id, to });
            await wait(260);
            const routes = (window.__chq.room() || {}).routes || {};
            if (Array.isArray(routes[piece.id]) && routes[piece.id].length) return { id: piece.id };
          }
          return { error: "no order on " + t.id + " was taken by the server" };
        }, target)
      : { error: "blue's frame carried no visible enemy piece within 10 s" };

    // One interleaved loop over blue's wire: sample the slice AND attempt the hover on the same
    // fresh frame. A visible enemy's walk toward blue is only gap-1 steps (visibility means the
    // gap sits inside sight), so the walk window is short — when the route expires before the
    // hover lands, the handed-over seat re-orders the piece and the window reopens. The cap mark
    // below samples the frame frozen at discovery, while the walk is fresh.
    let enemyWire = null;
    let capFrame = null;
    let enemyHover = 0;
    if (!ordered.error) {
      const until = Date.now() + 10000;
      let lastKeepalive = 0;
      while (Date.now() < until && enemyHover === 0) {
        const liveNow = await routesOf(pageA);
        const steps = liveNow[ordered.id];
        if (Array.isArray(steps) && steps.length) {
          if (enemyWire === null) { enemyWire = steps.length; capFrame = liveNow; }
          const spot = await pageA.evaluate((id) => {
            const room = window.__chq.room();
            const piece = (room.pieces || []).find((q) => q.id === id);
            return piece ? window.__chq.cellToScreen(piece.x, piece.y) : null;
          }, target.id);
          if (spot) {
            await pageA.mouse.move(spot.x, spot.y);
            const rep = await paint(pageA);
            if (rep.hoverPath > 0) { enemyHover = rep.hoverPath; break; }
          }
          await sleep(100);
        } else if (Date.now() - lastKeepalive > 400) {
          // the walk finished (or this frame lost sight of it): re-order one step — toward blue
          // while there is distance, one step AWAY once adjacent (never onto the enemy's cell).
          // Each accepted order reopens the route window.
          lastKeepalive = Date.now();
          await pageC.evaluate((t) => {
            const room = window.__chq.room();
            const piece = (room.pieces || []).find((p) => p.id === t.id);
            if (!piece) return;
            const gap = Math.max(Math.abs(t.bx - piece.x), Math.abs(t.by - piece.y));
            const sx = Math.sign(t.bx - piece.x);
            const sy = Math.sign(t.by - piece.y);
            const away = gap < 2;
            window.__chq.send({ op: "order", piece: piece.id, to: { x: piece.x + (away ? -sx : sx), y: piece.y + (away ? -sy : sy) } });
          }, target);
          await sleep(150);
        } else {
          await sleep(100);
        }
      }
    }
    mark("a visible enemy ordered by the handed-over seat puts its server-sliced route on blue's wire",
      enemyWire !== null && enemyWire <= 3,
      ordered.error ? ordered.error
        : "enemy route on the wire: " + (enemyWire === null ? "none within 10 s" : enemyWire + " steps (cap 3)"));

    // The enemy cap: the client holds none, the server's slice is what the frame carries. Sampled
    // on the frame frozen at discovery — the frame that carried the handed-over order — so an empty
    // set is a real red, not a disclosure. The note() degrade row 17216 item 1 retired is gone.
    const ownSide = await pageA.evaluate(() => String((window.__chq.room() || {}).you));
    const enemyRoutes = Object.entries(capFrame || {}).filter(([id]) => !id.startsWith(ownSide + ":"));
    const overCap = enemyRoutes.filter(([, steps]) => Array.isArray(steps) && steps.length > 3);
    mark("every enemy route in the live frame is at most the server's three steps",
      enemyRoutes.length > 0 && overCap.length === 0,
      enemyRoutes.length === 0
        ? "the frame carried no enemy route even on the frame that held the handed-over order"
        : overCap.length + " over the cap of " + enemyRoutes.length + " enemy routes, longest " +
          Math.max(0, ...enemyRoutes.map(([, s]) => (Array.isArray(s) ? s.length : 0))));

    // The bound is the wire's own step count plus one — it fails on an uncapped draw (5+ steps)
    // whether the painter counts steps or points.
    mark("hovering the visible enemy draws its route and no more than the server's slice (AC3)",
      enemyHover > 0 && enemyWire !== null && enemyHover <= enemyWire + 1,
      enemyWire === null ? "no enemy route on the wire to hover"
        : "hoverPath=" + enemyHover + " for " + target.id + " (the wire carried " + enemyWire + " steps; the bound is one more)");

    // ---- AC5: the hidden enemy carries nothing on the wire ---------------------------------------
    // The view filter is subtractive (view.mjs: a piece a seat may not see is ABSENT from the
    // payload, never sent with a hidden flag) and `destination` is owner-only (view.mjs:448-451).
    // So on blue's wire no route key and no destination may belong to a red piece blue cannot see.
    // The red roster is read from the handed-over seat — only red knows all of red.
    const redRoster = await pageC.evaluate(() => ((window.__chq.room() || {}).pieces || [])
      .filter((p) => String(p.side) === "red").map((p) => p.id));
    const blueFrame = await pageA.evaluate(() => {
      const room = window.__chq.room();
      const you = String(room.you);
      const foes = (room.pieces || []).filter((p) => String(p.side) !== you);
      return {
        seen: foes.map((p) => p.id),
        routeKeys: Object.keys(room.routes || {}).filter((id) => !id.startsWith(you + ":")),
        destKeys: foes.filter((p) => Boolean(p.destination)).map((p) => p.id),
      };
    });
    const hidden = redRoster.filter((id) => !blueFrame.seen.includes(id));
    const leaks = [...blueFrame.routeKeys, ...blueFrame.destKeys].filter((id) => hidden.includes(id));
    mark("hidden enemy pieces carry 0 route or destination entries on blue's wire (AC5)",
      leaks.length === 0,
      redRoster.length + " red pieces on the red seat, " + blueFrame.seen.length + " visible to blue, " +
      hidden.length + " hidden; leaks: " + JSON.stringify(leaks));

    // ---- the PEACE arm: 1986, an era that opens at peace ---------------------------------------
    const contextB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pageB = await contextB.newPage();
    pageB.on("pageerror", (err) => pageErrors.push(String(err)));
    await launchRoom(pageB, "1986", "e2e-pb846b-" + Date.now().toString(36).slice(-5));
    mark("a 1986 human-vs-bot room is open", await pageB.evaluate(() => String(window.__chq.room().era) === "1986"),
      "era read from the room frame");

    const dests = await pageB.evaluate(async (tries) => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const you = String(window.__chq.room().you);
      const orderable = (window.__chq.room().pieces || []).filter((p) => String(p.side) === you && p.domain !== "air" && p.orbit !== false);
      const out = [];
      for (const piece of orderable) {
        if (out.length >= 3) break;
        for (const [dx, dy] of tries) {
          const to = { x: piece.x + dx, y: piece.y + dy };
          if (to.x < 0 || to.y < 0) continue;
          window.__chq.send({ op: "destination", piece: piece.id, to });
          await wait(260);
          const now = (window.__chq.room().pieces || []).find((p) => p.id === piece.id);
          if (now && now.destination) {
            out.push({ id: piece.id, from: { x: piece.x, y: piece.y }, to, destination: now.destination });
            break;
          }
        }
      }
      return { orderable: orderable.length, set: out };
    }, ORDER_TRIES);
    mark("three own ground units hold starting destinations at peace", dests.set.length >= 3,
      dests.set.length + " of " + dests.orderable + " orderable: " + JSON.stringify(dests.set.map((d) => d.id)));

    await sleep(300);
    const pOff = await paint(pageB);
    const pOffState = await stateOf(pageB);
    mark("with the toggle off the painter draws none of the destination lines", pOff.pending === 0 && pOffState.showDestinations === false,
      "pending=" + pOff.pending + " showDestinations=" + pOffState.showDestinations);

    await pageB.mouse.click(640, 400);
    await pageB.keyboard.press("v");
    await sleep(350);
    const pOn = await paint(pageB);
    const pOnState = await stateOf(pageB);
    mark("`v` turns Show Destinations on at peace", pOnState.showDestinations === true, "state.showDestinations=" + pOnState.showDestinations);
    mark("one line per own unit with a destination, and none for the rest (peace arm)", pOn.pending === dests.set.length,
      "pending=" + pOn.pending + ", units with a destination=" + dests.set.length + " of " + dests.orderable + " orderable");
    const pRowPressed = await pageB.evaluate(() => document.getElementById("showDestinationsBtn").getAttribute("aria-pressed"));
    mark("the row's pressed state follows the key at peace", pRowPressed === "true", "aria-pressed=" + pRowPressed);
    await pageB.screenshot({ path: path.join(OUT, "pb846-peace-destinations-1280x800.png") });

    // AC(2), peace: the hover falls back to the owner-only destination field. ~1 s dwell.
    if (dests.set.length) {
      const target = dests.set[0];
      const hAt = await pageB.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), { x: target.from.x, y: target.from.y });
      await pageB.mouse.move(hAt.x, hAt.y);
      await sleep(1200);
      const pHover = await paint(pageB);
      mark("hovering an own unit shows its destination at peace", pHover.hoverPath > 0,
        "hoverPath=" + pHover.hoverPath + " for " + target.id);
    } else {
      mark("hovering an own unit shows its destination at peace", false, "no unit held a destination to hover");
    }

    // AC(4), client side: the owner-only gate. No enemy piece carries a destination.
    const wire = await pageB.evaluate(() => {
      const room = window.__chq.room() || {};
      const you = String(room.you);
      const enemies = (room.pieces || []).filter((p) => String(p.side) !== you);
      return { enemies: enemies.length, leaked: enemies.filter((p) => p.destination).map((p) => p.id) };
    });
    mark("no enemy piece carries a destination on the wire (owner-only)", wire.leaked.length === 0,
      wire.enemies + " enemy pieces in the frame, leaked=" + JSON.stringify(wire.leaked));

    // The zoom arm at peace.
    if (dests.set.length) {
      const focus = dests.set[0];
      const zAt = await pageB.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), { x: focus.from.x, y: focus.from.y });
      await pageB.mouse.click(zAt.x, zAt.y);
      await sleep(250);
      if (await pageB.$("#camFollow")) await pageB.click("#camFollow");
      for (let i = 0; i < 6; i++) {
        await pageB.keyboard.press("+");
        await sleep(90);
      }
      await sleep(300);
      const pZoom = await paint(pageB);
      mark("the destination lines survive the zoom at peace", pZoom.pending === dests.set.length,
        "pending=" + pZoom.pending + " at the zoomed view");
    } else {
      mark("the destination lines survive the zoom at peace", false, "no unit held a destination to focus");
    }

    // AC(5), second viewport. Refit first so the frame is the whole world, then shrink.
    await pageB.keyboard.press("0");
    await sleep(300);
    await pageB.setViewportSize({ width: 1024, height: 768 });
    await sleep(400);
    const pSmall = await paint(pageB);
    mark("the peace lines hold at 1024x768", pSmall.pending === dests.set.length,
      "pending=" + pSmall.pending + " at 1024x768");
    await pageB.screenshot({ path: path.join(OUT, "pb846-peace-destinations-1024x768.png") });

    mark("no page error", pageErrors.length === 0, pageErrors.join(" | "));
  } finally {
    const passed = evidence.filter((row) => row.ok === true).length;
    const verdict = { failed, viewports: ["1280x800", "1024x768"], base: BASE, evidence };
    writeFileSync(path.join(OUT, "pb846-leg.json"), JSON.stringify(verdict, null, 2));
    console.log("pb846-show-destinations: " + passed + " passed / " + failed + " failed");
    await browser.close();
    if (child) child.kill("SIGTERM");
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});