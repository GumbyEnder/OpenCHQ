// T-009 AC10: the live combat hand-check.
//
// One fight, on the deployed build, driven through the real page and the real socket: a bought tank
// is ordered into contact, and the enemy's strength delta is compared with the cell of the 0x18f0
// pairing matrix that the shipped config says applies. Every number below comes out of
// window.__chq.room(); the only local read is config/game.json, to name the expected cell.
//
//   node tests/e2e/combat-handcheck.mjs --url=https://openchq-web-production.up.railway.app
//   node tests/e2e/combat-handcheck.mjs --url=http://127.0.0.1:8094 --out=/tmp/hc
//
// Screenshots and the JSON evidence land in --out (default notes/t009/handcheck-live).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright } from "./playwright.mjs";
import { evidenceDir } from "./evidence.mjs";
import { createWitness, landRangeFromConfig } from "./combat-handcheck-witness.mjs";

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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  const parked = opening && away ? await orderTo(opening.id, away) : null;
  mark("opening infantry sent away", Boolean(parked), {
    piece: opening && opening.id, at: opening && { x: opening.x, y: opening.y }, ordered: parked,
    why: "behind the capital and off the bot's line of march, so only the tank is in range when it arrives",
  });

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
  let enemy = null;
  const deadline = Date.now() + WAIT_MS;
  let lastRound = -1;
  while (Date.now() < deadline) {
    const cur = await room();
    if (!cur) break;
    const me = (cur.pieces || []).find((p) => p.id === tankId);
    if (me) tankId = me.id;
    const foes = (cur.pieces || []).filter((p) => p.side !== cur.you && p.domain === "land");
    if (foes.length) {
      foes.sort((a, b) => dist(a, me || cur.capitals[cur.you]) - dist(b, me || cur.capitals[cur.you]));
      if (me && dist(foes[0], me) <= 6) { enemy = foes[0]; break; }
    }
    if (Number(cur.round) >= lastRound + 10) {
      lastRound = Number(cur.round);
      console.log("round " + cur.round + " tank " + JSON.stringify(me && { x: me.x, y: me.y, s: me.strength }) + " foes " + foes.length);
    }
    await sleep(300);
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
  if (advance) {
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
  const witness = createWitness({ landRange: LAND_RANGE });
  let attackerGone = null;
  while (Date.now() < fightDeadline && !loss) {
    const cur = await room();
    if (!cur) {
      mark("fight sampling", false, { why: "the room closed while the fight was being sampled" });
      break;
    }
    const step = witness.observe({ round: cur.round, pieces: cur.pieces || [], you: cur.you, tankId });
    if (step.kind === "graded") {
      loss = step.loss;
      enemyNow = step.enemyNow;
      break;
    }
    if (step.kind === "attacker-gone") {
      attackerGone = step.gone;
      break;
    }
    await sleep(120);
  }
  if (attackerGone) {
    mark("attacker disappeared", false, {
      ...attackerGone, landRangeCells: LAND_RANGE,
      why_it_is_named: "a leg that cannot grade the contact round must say so on the frame it happens, not sit out 240 s and throw 'no loss'",
    });
    await shot("03-attacker-gone.png").catch(() => {});
    throw new Error("the attacker disappeared before a strike could be graded: "
      + JSON.stringify(attackerGone.lastSeen) + (attackerGone.refusals.length ? " refused: " + attackerGone.refusals.join("; ") : ""));
  }
  await shotAt("03-after-fight.png", { x: enemyNow.x, y: enemyNow.y });
  afterShot = "03-after-fight.png";
  await shot("04-after-fight-full.png");
  await page.click("#clockBtn").catch(() => {});

  if (!loss) throw new Error("no enemy strength loss observed in the window");
  const expected = cellFor("tank", { kind: loss.enemy.kind, entrenched: loss.enemyEntrenched });
  mark("matrix cell named", expected !== null, {
    attacker: "tank (kind " + KIND_CODE.tank + ")",
    defender: loss.enemy.kind + (loss.enemyEntrenched ? " (entrenched, kind 3)" : ""),
    cell: expected, config: "config.combat.measured.value.damageMatrix",
  });
  const multiplier = expected && loss.delta !== expected ? loss.delta / expected : 1;
  mark("fight matches the shipped cell", Boolean(expected) && Math.abs(loss.delta - expected) < 0.001,
    { ...loss, expectedCell: expected, multiplier, beforeShot, afterShot,
      note: multiplier !== 1 ? "the observed loss is not the base cell: a modifier or a second shooter was in play" : "no modifier applied" });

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
