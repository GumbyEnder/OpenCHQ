// T-009 AC10: the live combat hand-check.
//
// One fight, on the deployed build, driven through the real page and the real socket: a bought tank
// is ordered into contact, and the enemy's strength delta is compared with the SHIPPED fight for
// that pairing - web/server/combat.mjs damageFor(), which is the matrix cell after the defender's
// terrain cover, flank/rear and entrenchment. (PB-358: it used to compare with the raw 0x18f0 cell,
// so a city fight shipping 13 sat red against 20.) Every number below comes out of
// window.__chq.room(); the local reads are config/game.json (to name the raw cell) and the board the
// live host serves (to name the cover).
//
//   node tests/e2e/combat-handcheck.mjs --url=https://openchq-web-production.up.railway.app
//   node tests/e2e/combat-handcheck.mjs --url=http://127.0.0.1:8094 --out=/tmp/hc
//   node tests/e2e/combat-handcheck.mjs --url=<base> --gone-frames=40
//
// PB-359: --gone-frames=K bounds how long the fight sampler keeps feeding frames after the attacker
// leaves the pieces list. 0 (the default) keeps the contact window open to its own deadline: the
// contact round does not stop when our tank dies, so a later frame can still grade the strike.
//
// Screenshots and the JSON evidence land in --out (default notes/t009/handcheck-live).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { createWitness, keepsSampling, landRangeFromConfig } from "./combat-handcheck-witness.mjs";
// PB-358: the expected number is the SHIPPED fight, so the leg runs the server's own damageFor and
// names the defender's terrain off the board the live host serves. Tests-only: neither module is
// changed by this leg.
import { boardPayload, resetBoardCache, TERRAIN } from "../../web/server/board.mjs";
import { damageFor } from "../../web/server/combat.mjs";
import { boardDigest, gradeFight, terrainAt } from "./combat-handcheck-cell.mjs";

import { pinAtStartup } from "./pin.mjs";

await pinAtStartup(import.meta.url);

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..", "..");

function argOf(name, fallback = "") {
  const hit = process.argv.find((value) => value.startsWith("--" + name + "="));
  if (hit) return hit.slice(name.length + 3);
  const index = process.argv.indexOf("--" + name);
  if (index >= 0 && process.argv[index + 1] && !process.argv[index + 1].startsWith("--")) return process.argv[index + 1];
  return fallback;
}

const BASE = (argOf("url", process.env.E2E_URL || "") || "").replace(/\/+$/, "");
if (!BASE) {
  console.error("usage: node tests/e2e/combat-handcheck.mjs --url=<base url> [--out=<dir>]");
  process.exit(2);
}
const OUT = evidenceDir("t009-handcheck-live", argOf("out"));
mkdirSync(OUT, { recursive: true });
const ERA = argOf("era", "1942");
const WAIT_MS = Number(argOf("wait", "600000")) || 600000;
// PB-359: K frames to keep sampling after the attacker leaves the pieces list. 0 (default) samples
// to the contact window's own deadline; a gate that names a K passes --gone-frames=K.
const GONE_FRAMES_RAW = argOf("gone-frames", "0");
const GONE_FRAMES = GONE_FRAMES_RAW === "" ? 0 : Number(GONE_FRAMES_RAW);
if (!Number.isInteger(GONE_FRAMES) || GONE_FRAMES < 0) {
  console.error("--gone-frames must be a non-negative integer, got " + JSON.stringify(GONE_FRAMES_RAW));
  process.exit(2);
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// PB-361: how the leg stages its contact. "wait" is the old behaviour - hope the bot's column
// walks within 6 cells of our capital (RUN B: it never does; the 1942 bot masses near its own
// capital). "isolated" stages the contact itself: it picks the (attacker, defender) PAIR with the
// shortest walk where the defender has at most one other enemy within 3 cells and no second blue
// shooter in reach, walks the attacker onto a cell inside land range, and holds. RUN A charged the
// mass and died 3 cells short with no target link; this stages a 1v1 that survives to be graded.
const STAGE = String(argOf("stage", "isolated") || "isolated").toLowerCase();
if (STAGE !== "isolated" && STAGE !== "wait") {
  console.error("--stage must be isolated or wait, got " + JSON.stringify(STAGE));
  process.exit(2);
}

const config = JSON.parse(readFileSync(path.join(root, "config", "game.json"), "utf8"));
const matrix = config.combat.measured.value.damageMatrix;
// PB-353 re-cut: land range is config.combat.landEngageCells.value and nothing else. A missing key
// throws HERE, at load, instead of being papered over by a silent default - the default was the
// defect, not the value.
const LAND_RANGE = landRangeFromConfig(config);
// `kinds` is code -> name (1: "infantry", ...), so the cell lookup needs the inverse.
const KIND_CODE = {};
for (const [code, name] of Object.entries(matrix.kinds)) KIND_CODE[name] = Number(code);
const cellFor = (attacker, defender) => {
  const a = KIND_CODE[attacker] || 0;
  let target = defender.kind;
  if (defender.entrenched === true && target === "infantry") target = "entrenched infantry";
  const d = KIND_CODE[target] || 0;
  if (!a || !d) return null;
  if (d === 9) return Number(matrix.kindNineColumn[String(a)]);
  return Number((matrix.rows[String(a)] || [])[d] || 0);
};

const evidence = [];
function mark(step, ok, detail) {
  evidence.push({ step, ok: Boolean(ok), detail });
  console.log((ok ? "OK   " : "FAIL ") + step + " :: " + JSON.stringify(detail));
  writeFileSync(path.join(OUT, "combat-handcheck.json"), JSON.stringify(evidence, null, 2));
}

const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
page.on("pageerror", (err) => console.log("pageerror " + err.message));

const room = () => page.evaluate(() => window.__chq.room());
const stateOf = () => page.evaluate(() => window.__chq.state());
const boardNote = () => page.evaluate(() => (document.querySelector("#boardNote") || {}).textContent || "");
const dist = (a, b) => {
  const raw = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(raw, 320 - raw);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
};

async function shot(name) {
  const file = path.join(OUT, name);
  await page.screenshot({ path: file });
  console.log("shot " + file);
  return file;
}
async function shotAt(name, cell, box = { w: 640, h: 480 }) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const vp = page.viewportSize();
  const clip = {
    x: Math.max(0, Math.min(vp.width - 40, point.x - box.w / 2)),
    y: Math.max(0, Math.min(vp.height - 40, point.y - box.h / 2)),
    width: Math.min(box.w, vp.width),
    height: Math.min(box.h, vp.height),
  };
  const file = path.join(OUT, name);
  await page.screenshot({ path: file, clip });
  console.log("shot " + file + " clip " + JSON.stringify(clip));
  return file;
}
async function clickCell(cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  const vp = page.viewportSize();
  if (point.x < 0 || point.y < 0 || point.x > vp.width || point.y > vp.height) {
    await page.click("#camFit");
    await sleep(250);
    return clickCell(cell);
  }
  await page.mouse.click(point.x, point.y);
  await sleep(180);
}
async function hoverCell(cell) {
  const point = await page.evaluate(({ x, y }) => window.__chq.cellToScreen(x, y), cell);
  await page.mouse.move(point.x, point.y);
  await sleep(120);
}

async function buy(kind, near) {
  await page.click('#nav button[data-dialog="buy"]');
  await sleep(200);
  await page.click('button.buyrow[data-kind="' + kind + '"]');
  await page.waitForFunction(() => window.__chq.state().placement === true, null, { timeout: 15000 }).catch(() => {});
  const cells = await page.evaluate(() => window.__chq.legalCells(6000));
  const first = await room();
  const had = new Set((first.pieces || []).map((p) => p.id));
  const taken = new Set((first.pieces || []).map((p) => p.x + "," + p.y));
  const target = [...cells].filter((c) => !taken.has(c.x + "," + c.y)).sort((a, b) => dist(a, near) - dist(b, near))[0];
  if (!target) return null;
  await clickCell(target);
  await page.waitForFunction((n) => window.__chq.room().pieces.some((p) => !n.includes(p.id)), [...had],
    { timeout: 20000 }).catch(() => {});
  const after = await room();
  return (after.pieces || []).find((p) => !had.has(p.id)) || null;
}

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.body.classList.contains("booting"), null, { timeout: 20000 });
  const version = await page.evaluate(() => fetch("/api/version").then((r) => r.json()));
  mark("live build", Boolean(version && version.short), version);

  let signedIn = await page.evaluate(() => Boolean(window.__chq && window.__chq.me()));
  if (!signedIn) {
    const name = "hc" + Date.now().toString(36).slice(-8);
    const password = "pw-" + Math.random().toString(36).slice(2, 12);
    await page.fill("#register input[name=username]", name);
    await page.fill("#register input[name=password]", password);
    await page.click("#register button[type=submit]");
    await page.waitForSelector("#play:not(.hidden)", { timeout: 20000 });
    mark("registered", true, name);
  } else {
    mark("signed in", true, "session");
  }

  if (await room()) {
    await page.click("#quitBtn");
    await page.waitForFunction(() => !window.__chq.room(), null, { timeout: 15000 }).catch(() => {});
  }
  await page.selectOption('#launch select[name="era"]', ERA);
  await page.selectOption('#launch select[name="side"]', "blue");
  await page.click('#launch button[type=submit]');
  await page.waitForFunction((wanted) => window.__chq.room() && String(window.__chq.room().era) === wanted, ERA,
    { timeout: 20000, polling: 100 });
  let r = await room();
  const capital = r.capitals[r.you];
  mark("match open", Boolean(r.id), { id: r.id, era: r.era, round: r.round, capital, speed: r.speed });

  // Speed is a CLI knob (--speed=N), default 1: 5 s a round, slow enough for the 300 ms room
  // sampler to see the first exchange alone. At speed 6 a round is 0.6 s, so two exchanges can
  // land inside one poll and the reading looks like a double cell; the evidence records which
  // speed produced the number so a report never has to guess.
  const wantSpeed = Number(argOf("speed", "1")) || 1;
  const setSpeed = async (want) => {
    for (let i = 0; i < 8; i++) {
      const read = await page.evaluate(() => (document.querySelector("#speedReadout") || {}).textContent || "");
      const shown = Number((read.match(/\d+/) || [0])[0]);
      if (shown === want) break;
      await page.click(shown < want ? "#speedUp" : "#speedDown");
      await sleep(120);
    }
    return page.evaluate(() => (document.querySelector("#speedReadout") || {}).textContent || "");
  };
  mark("speed set", true, { want: wantSpeed, readout: await setSpeed(wantSpeed) });

  const tank = await buy("tank", capital);
  mark("tank bought", Boolean(tank), tank ? { id: tank.id, x: tank.x, y: tank.y, kind: tank.kind, strength: tank.strength } : null);
  if (!tank) throw new Error("no tank placed");
  let tankId = tank.id;

  // The bot's land piece marches on OUR capital (bot.mjs approachCells), and the opening infantry
  // stands there too. Send that infantry BEHIND the capital, away from the enemy's line of march:
  // parking it east of the capital put it straight into the bot's column and the column stopped
  // to fight it. With the corridor clear and the infantry out of range, the only blue piece in
  // range when the bot arrives is the tank: one shooter, one matrix cell.
  const clockIs = async (want) => {
    const cur = await room();
    if (cur && cur.clock === want) return true;
    await page.click("#clockBtn").catch(() => {});
    await page.waitForFunction((w) => { const x = window.__chq.room(); return x && x.clock === w; }, want,
      { timeout: 8000 }).catch(() => {});
    const after = await room();
    return Boolean(after && after.clock === want);
  };
  const orderTo = async (pieceId, cell) => {
    // A piece left selected by an earlier attempt turns the next click on a piece into an ORDER for
    // it, so the selection check below fails and the leg stages nothing. Escape clears it first.
    await page.keyboard.press("Escape").catch(() => {});
    await sleep(80);
    const cur = await room();
    const me = (cur.pieces || []).find((p) => p.id === pieceId);
    if (!me) return null;
    await clickCell({ x: me.x, y: me.y });
    await page.waitForFunction(() => window.__chq.state().selected !== null, null, { timeout: 8000 }).catch(() => {});
    const selected = await page.evaluate(() => window.__chq.state().selected);
    if (String(selected) !== String(pieceId)) return null;
    await hoverCell(cell);
    // PB-353 staging: the note lands on the hover's own frame, so a fixed 120 ms read raced it and
    // a slow frame staged no order at all (3 of 5 live attempts). Wait for the route sentence.
    const routed = await page.waitForFunction(
      () => /^Route:/.test((document.querySelector("#boardNote") || {}).textContent || ""),
      null, { timeout: 4000, polling: 50 }).then(() => true).catch(() => false);
    if (!routed) return null;
    await clickCell(cell);
    await sleep(300);
    return cell;
  };

  await clockIs("running");
  await clockIs("held"); // pause while the orders are given
  const opening = (await room()).pieces.find((p) => p.side === r.you && p.domain === "land" && p.id !== tankId);
  const foeCap = (r.capitals && r.capitals[r.you === "blue" ? "red" : "blue"]) || capital;
  const rawDx = Number(foeCap.x) - Number(capital.x);
  const dx = Math.sign(Math.abs(rawDx) > 160 ? -rawDx : rawDx);
  const dy = Math.sign(Number(foeCap.y) - Number(capital.y));
  const away = opening && {
    x: (Number(capital.x) - dx * 10 + 320) % 320,
    y: Math.max(0, Math.min(135, Number(capital.y) - dy * 10)),
  };
  // Only the "wait" staging needs the corridor cleared: it parks the opening infantry so the bot's
  // column meets the bought tank alone. "isolated" stages the attacker nearest an isolated enemy,
  // and that piece may BE the opening infantry - moving it away first would spend the walk twice.
  const parked = STAGE === "wait" && opening && away ? await orderTo(opening.id, away) : null;
  if (STAGE === "wait") {
    mark("opening infantry sent away", Boolean(parked), {
      piece: opening && opening.id, at: opening && { x: opening.x, y: opening.y }, ordered: parked,
      why: "behind the capital and off the bot's line of march, so only the tank is in range when it arrives",
    });
  }

  // --advance=1 sends the tank AT the enemy capital instead of standing on our own: the bot's
  // column meets it in the open, so the contact is an order rather than a wait (gate 3557 item 2).
  // The enemy capital is the one enemy-held point the room names without a sighting, so it is the
  // target a player would use at round 0.
  const advance = /^(1|yes|true)$/i.test(argOf("advance", ""));
  if (advance) {
    const ordered = await orderTo(tankId, foeCap);
    mark("tank ordered at the enemy capital", Boolean(ordered), { piece: tankId, to: foeCap, from: { x: tank.x, y: tank.y } });
  }
  await shot("01-match-open.png");
  await clockIs("running");

  // Wait for the bot's land piece to come into sight, then pause on the sighting so the "before"
  // bar is the one the first exchange starts from rather than one an exchange already reduced.
  //
  // PB-361: "isolated" does not wait for the column to find us. It picks the pair with the
  // shortest walk (isolated defender, single blue shooter) and holds the attacker on a cell inside
  // land range, re-ordering only when the destination changes. The engine's reach is a SQUARED
  // threshold (5 for a 2-cell land range), so the cell is chosen by d^2 <= landRange^2 + 1 and not
  // by Chebyshev - a (2,2) offset is 8 and would park the attacker out of range with no target
  // link, which is exactly the frame RUN A graded as "attacker disappeared".
  const sq = (a, b) => {
    const raw = Math.abs(Number(a.x) - Number(b.x));
    const dx = Math.min(raw, 320 - raw);
    const dy = Math.abs(Number(a.y) - Number(b.y));
    return dx * dx + dy * dy;
  };
  const reach2 = LAND_RANGE * LAND_RANGE + 1;
  const ATTACKER_KINDS = new Set(["tank", "infantry"]);
  let attackerId = tankId;
  const cellsInReach = (cell) => {
    const out = [];
    for (let dx = -LAND_RANGE; dx <= LAND_RANGE; dx++) {
      for (let dy = -LAND_RANGE; dy <= LAND_RANGE; dy++) {
        const c = { x: ((Number(cell.x) + dx) % 320 + 320) % 320, y: Math.max(0, Math.min(135, Number(cell.y) + dy)) };
        if (sq(c, cell) <= reach2) out.push(c);
      }
    }
    return out;
  };

  let enemy = null;
  const deadline = Date.now() + WAIT_MS;
  let lastRound = -1;
  let staged = null;
  let stagedRound = -99;
  let chosenPair = null;
  let chosenRound = -999;
  let absent = 0;
  let lastMe = null;
  let progressCell = null;
  let progressRound = 0;
  while (Date.now() < deadline) {
    const cur = await room();
    if (!cur) break;
    const pieces = cur.pieces || [];
    const attackers = pieces.filter((p) => p.side === cur.you && p.domain === "land" && ATTACKER_KINDS.has(String(p.kind)));
    const me = attackers.find((p) => String(p.id) === String(attackerId)) || null;
    const foes = pieces.filter((p) => p.side !== cur.you && p.domain === "land");
    if (me) {
      absent = 0;
      lastMe = { x: me.x, y: me.y, s: me.strength, round: Number(cur.round) };
      if (!progressCell || progressCell.x !== me.x || progressCell.y !== me.y) {
        progressCell = { x: me.x, y: me.y };
        progressRound = Number(cur.round);
      }
    } else {
      absent += 1;
      if (absent >= 2) {
        throw new Error("the staged attacker was destroyed before it reached the contact"
          + " (round " + cur.round + ", last seen " + JSON.stringify(lastMe) + ")");
      }
    }
    if (STAGE === "isolated" && me && foes.length) {
      const pairValid = chosenPair
        && String(chosenPair.attacker) === String(me.id)
        && foes.some((f) => String(f.id) === String(chosenPair.defender));
      if (!pairValid || (Number(cur.round) - chosenRound > 30 && sq(me, chosenPair.defenderAt) > reach2)) {
        // The pair is chosen by the SHORTEST WALK. Ranking the defender alone sent an attacker 71
        // cells into the bot's mass, where it was destroyed two cells short (measured r37-38 and
        // again on the live leg's RUN A). An attacker already near an isolated enemy is a short
        // walk and a fight that survives long enough to be graded.
        const pairs = [];
        for (const a of attackers) {
          for (const f of foes) {
            const crowd = foes.filter((g) => String(g.id) !== String(f.id) && dist(g, f) <= 3).length;
            if (crowd > 1) continue;
            // a second blue shooter inside reach of the defender makes the drop a compound sum
            const second = attackers.some((b) => String(b.id) !== String(a.id) && sq(b, f) <= reach2);
            if (second) continue;
            pairs.push({ attacker: a.id, defender: f.id, defenderAt: { x: f.x, y: f.y }, crowd, walk: sq(a, f) });
          }
        }
        pairs.sort((x, y) => x.walk - y.walk || x.crowd - y.crowd);
        if (!pairs.length) {
          for (const a of attackers) for (const f of foes) {
            pairs.push({ attacker: a.id, defender: f.id, defenderAt: { x: f.x, y: f.y }, crowd: null, walk: sq(a, f) });
          }
          pairs.sort((x, y) => x.walk - y.walk);
        }
        const next = pairs[0];
        if (!next) break;
        chosenPair = next;
        chosenRound = Number(cur.round);
        if (String(next.attacker) !== String(attackerId)) {
          attackerId = next.attacker;
          staged = null;
          mark("staged attacker chosen", true, {
            piece: attackerId, defender: next.defender, walkCells2: next.walk, crowd: next.crowd,
            why: "the blue land piece with the shortest walk to an isolated enemy",
          });
          continue;
        }
      }
      const target = foes.find((f) => String(f.id) === String(chosenPair.defender));
      if (!target) continue;
      if (sq(target, me) <= reach2) {
        enemy = target;
        tankId = me.id;
        mark("attacker staged inside land range", true, {
          piece: me.id, at: { x: me.x, y: me.y }, target: target.id, targetAt: { x: target.x, y: target.y },
          crowd: chosenPair.crowd, distance2: sq(target, me), landRangeCells: LAND_RANGE, reach2,
          why: "one shooter and one isolated defender inside reach - the exchange this round is gradeable",
        });
        break;
      }
      const near = cellsInReach(target).sort((a, b) => sq(a, me) - sq(b, me) || dist(a, me) - dist(b, me))[0];
      // ONE order per destination: re-issuing the same order every 6 rounds kept an attacker
      // between x=106 and x=112 for 120 rounds (measured), while a single order walked 79 -> 148
      // in 36. A destination change or a real stall re-orders; the clock does the rest.
      const stalled = Number(cur.round) - progressRound >= 10;
      if (near && (!staged || staged.x !== near.x || staged.y !== near.y || stalled)) {
        const ordered = await orderTo(me.id, near);
        stagedRound = Number(cur.round);
        staged = { ...near, target: target.id, crowd: chosenPair.crowd };
        mark("attacker ordered inside land range of the isolated defender", Boolean(ordered), {
          piece: me.id, to: near, target: target.id, crowd: chosenPair.crowd,
          targetAt: { x: target.x, y: target.y }, distance2: sq(near, target), landRangeCells: LAND_RANGE,
        });
      }
    } else if (foes.length) {
      const here = me || cur.capitals[cur.you];
      foes.sort((a, b) => dist(a, here) - dist(b, here));
      if (me && dist(foes[0], me) <= 6) { enemy = foes[0]; break; }
    }
    if (Number(cur.round) >= lastRound + 10) {
      lastRound = Number(cur.round);
      console.log("round " + cur.round + " attacker " + JSON.stringify(me && { x: me.x, y: me.y, s: me.strength })
        + " foes " + foes.length + (staged ? " staged " + JSON.stringify(staged) : ""));
    }
    await sleep(STAGE === "isolated" ? 150 : 300);
  }
  if (!enemy) throw new Error("no enemy land piece came into sight around the capital");

  await clockIs("held"); // pause on the sighting
  await sleep(250);
  const sighted = (await room()).pieces.find((p) => p.id === enemy.id) || enemy;
  mark("enemy visible", true, {
    id: sighted.id, kind: sighted.kind, x: sighted.x, y: sighted.y,
    strength: sighted.strength, entrenched: sighted.entrenched === true, round: sighted.round,
  });
  enemy = sighted;

  // A sighting at 6 cells is out of land range (2). Close the last few cells with an order rather
  // than waiting for the bot to choose us: walk onto its cell and the walker stops one short.
  // PB-361: charging the sighted piece is the "wait" staging's step. In "isolated" mode the tank is
  // already standing on a cell inside reach and must hold there; walking onto the defender would
  // trade the reachable cell for a moving one and lose the exchange.
  if (advance && STAGE === "wait") {
    const closed = await orderTo(tankId, { x: enemy.x, y: enemy.y });
    mark("tank ordered onto the sighted piece", Boolean(closed), { piece: tankId, to: { x: enemy.x, y: enemy.y }, target: enemy.id });
    await sleep(250);
  }

  // Sample every round until the enemy's bar moves. Before/after screenshots at the fight.
  let beforeShot = null;
  let afterShot = null;
  let loss = null;
  let enemyNow = enemy;
  await shotAt("02-before-fight.png", { x: enemy.x, y: enemy.y });
  beforeShot = "02-before-fight.png";
  await clockIs("running");
  const fightDeadline = Date.now() + 240000;
  // PB-353: the sampler is combat-handcheck-witness.mjs. Its test replays frames without a match;
  // the witness, the monotonic guard and the named FAIL all live there and this loop only feeds it.
  const witness = createWitness({ landRange: LAND_RANGE, goneFrames: GONE_FRAMES });
  let attackerGone = null;
  let goneSamples = 0;
  while (Date.now() < fightDeadline && !loss) {
    const cur = await room();
    if (!cur) {
      mark("fight sampling", false, { why: "the room closed while the fight was being sampled" });
      break;
    }
    const step = witness.observe({ round: cur.round, pieces: cur.pieces || [], you: cur.you, tankId });
    goneSamples = Math.max(goneSamples, witness.absentFrames);
    if (step.kind === "graded") {
      loss = step.loss;
      enemyNow = step.enemyNow;
      break;
    }
    // PB-359: an attacker-gone frame is an observation, not the end of the leg. The contact round
    // keeps running after the tank is killed, so the remaining frames are sampled and a later drop
    // still reaches the grading block. Only keepsSampling() ends the loop early (a spent
    // --gone-frames tail); with the default K=0 the window deadline does it.
    if (step.kind === "attacker-gone" && !attackerGone) attackerGone = step.gone;
    if (!keepsSampling(step)) break;
    await sleep(120);
  }
  await shotAt("03-after-fight.png", { x: enemyNow.x, y: enemyNow.y });
  afterShot = "03-after-fight.png";
  await shot("04-after-fight-full.png");
  await page.click("#clockBtn").catch(() => {});

  if (!loss) {
    if (attackerGone) {
      mark("attacker disappeared", false, {
        ...attackerGone, landRangeCells: LAND_RANGE,
        framesAfterGone: goneSamples, goneFrames: GONE_FRAMES,
        why_it_is_named: "the contact round was sampled past the attacker's last frame and no "
          + "frame in the window could be graded; the leg still fails by name",
      });
      await shot("03-attacker-gone.png").catch(() => {});
      throw new Error("the attacker disappeared before a strike could be graded: "
        + JSON.stringify(attackerGone.lastSeen)
        + " (sampled " + goneSamples + " frame(s) after it left"
        + (GONE_FRAMES ? ", --gone-frames=" + GONE_FRAMES : ", to the window deadline") + ")"
        + (attackerGone.refusals.length ? " refused: " + attackerGone.refusals.join("; ") : ""));
    }
    throw new Error("no enemy strength loss observed in the window");
  }

  // PB-358: the number this leg compares against is the SHIPPED fight, not the raw matrix row.
  // damageFor is the function resolve() applies, so the defender's terrain cover - and flank/rear,
  // entrenchment and shore fire after it - arrive by construction instead of being re-derived here.
  // It reads its own board, so the board is checked first: a cover cell named off a different
  // terrain map is a different fight, and 10659 filed exactly that (raw 20 against a city's 13).
  const served = await page.evaluate(async () => {
    const res = await fetch("/api/board", { cache: "no-store" });
    if (!res.ok) return { error: "HTTP " + res.status };
    const json = await res.json();
    return {
      source: json.source || null, width: Number(json.width) || 320, height: Number(json.height) || 136,
      cells: Array.isArray(json.cells) ? json.cells : null,
    };
  });
  let board = boardPayload();
  let alignment = {
    servedSource: served.source || null, served: boardDigest(served.cells),
    instrumentSource: board.source, instrument: boardDigest(board.cells), reread: false,
  };
  if (served.cells && alignment.served !== alignment.instrument) {
    // A developer host pointed at the extract (OPENCHQ_DATA or local/data_root.txt) can name a
    // different terrain map than the host that fought. The baked board is what a public host serves,
    // so fall back to it once, re-digest, and let the arm below be the verdict.
    process.env.OPENCHQ_NO_EXTRACT = "1";
    resetBoardCache();
    board = boardPayload();
    alignment = { ...alignment, instrumentSource: board.source, instrument: boardDigest(board.cells), reread: true };
  }
  mark("instrument board is the board live serves", Boolean(served.cells) && alignment.served === alignment.instrument, {
    ...alignment, error: served.error || null,
    why: "the shipped cell is named off this board; a different terrain map would name a different fight",
  });

  // PB-361: the attacker is whichever blue land piece was staged, so the raw cell is named off ITS
  // kind. Hard-coding "tank" here would have printed cell 20 for an infantry attack that ships 10.
  const attackerKind = String(loss.attacker.kind || "tank");
  const expected = cellFor(attackerKind, { kind: loss.enemy.kind, entrenched: loss.enemyEntrenched });
  mark("matrix cell named", expected !== null, {
    attacker: attackerKind + " (kind " + (KIND_CODE[attackerKind] ?? "?") + ")",
    defender: loss.enemy.kind + (loss.enemyEntrenched ? " (entrenched, kind " + KIND_CODE["entrenched infantry"] + ")" : ""),
    cell: expected, config: "config.combat.measured.value.damageMatrix",
    role: "the raw 0x18f0 cell, carried for the report; it is not the fight once cover applies",
  });

  // The defender's cell is where it stood when the bar moved: the shipped fight reads cover from it.
  const fightTerrain = terrainAt(board.cells, loss.enemy.at.x, loss.enemy.at.y);
  mark("terrain named for the defender's cell", fightTerrain !== null, {
    cell: loss.enemy.at, terrainId: fightTerrain,
    terrain: fightTerrain === null ? null : (TERRAIN[fightTerrain] || "unknown"),
    board: board.source,
  });

  // The pair the server fought, as the witness saw it. damageFor compares the attacker's facing with
  // the defender's and only applies flank/rear while the defender is fighting a THIRD piece, so both
  // facings and the defender's target link are handed over rather than assumed absent.
  const attackerPiece = {
    id: loss.attacker.id, side: loss.attacker.side || "blue", domain: loss.attacker.domain || "land",
    kind: loss.attacker.kind, x: loss.attacker.at.x, y: loss.attacker.at.y,
    strength: loss.attacker.strength, maxStrength: 100,
    facing: loss.attacker.facing ?? null, fighting: loss.attacker.fighting ?? null,
  };
  const defenderPiece = {
    id: loss.enemy.id, side: loss.enemySide || "red", domain: loss.enemyDomain || "land",
    kind: loss.enemy.kind, x: loss.enemy.at.x, y: loss.enemy.at.y,
    strength: loss.after, maxStrength: 100,
    entrenched: loss.enemyEntrenched === true,
    facing: loss.enemyFacing ?? null, fighting: loss.enemyFighting ?? null,
  };
  const fight = damageFor(attackerPiece, defenderPiece);
  const graded = gradeFight({ fight, observed: loss.delta, rawCell: expected });
  mark("fight matches the shipped cell", graded.ok, {
    ...loss, rawCell: expected, shippedCell: graded.shipped, base: fight.base, covered: fight.covered,
    modifiers: graded.modifiers, compared: graded.compared,
    terrain: fightTerrain === null ? null : (TERRAIN[fightTerrain] || "unknown"),
    board: { instrument: board.source, served: served.source },
    beforeShot, afterShot, note: graded.note,
  });

  writeFileSync(path.join(OUT, "combat-handcheck.json"), JSON.stringify(evidence, null, 2));
  const failed = evidence.filter((row) => !row.ok).length;
  console.log("\nhand-check: " + (evidence.length - failed) + " ok, " + failed + " failed; evidence " + path.join(OUT, "combat-handcheck.json"));
  await browser.close();
  process.exit(failed ? 1 : 0);
} catch (err) {
  mark("hand-check aborted", false, String(err && err.stack || err));
  await shot("99-abort.png").catch(() => {});
  await browser.close();
  process.exit(1);
}
