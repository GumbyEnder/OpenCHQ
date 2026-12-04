// PB-569 4/4: the mandatory peace is a REAL-TIME window, not a round count - and the toggle that
// starts the clock has to be proved by STATE, never by a counter delta.
//
// 1986 opens with peace.mandatoryUnits 7646 at 59.17 units/s (config/game.json, PB-507), so
// Begin Hostilities is refused for ~130 s of wall time; 2023 opens at 300 s. `peace.units` is the
// live counter the War panel draws; the button enables at 0, while `active` stays true until a
// seat breaks it.
//
// PB-569 4/4 (room 13187 AC1-AC3), after frodo's gate measured the first helper crediting a PAUSE
// as a start: a click on #clockBtn TOGGLES, and while the room is held the page's own `clock` is
// stale, so neither that field nor a counter drop is proof.
//   * a PAUSE still delivers the frames already in flight, so units fall ~9-21 inside a settle
//     window and a post-click decrease credits a pause as "running" (measured live: 6377.75 units
//     frozen for 180 s, War panel answering "The mandatory peace has not elapsed yet.").
//   * a dialog over the button swallows page.click, and a `.catch(() => {})` hides it.
// The proof is the one the acceptance names: read `clock` from a frame the page received AFTER the
// click. The page REPLACES its room object on every room frame (`room = message.room`,
// app.js:5294/5336), so object identity inside the page is an exact "a newer frame landed" test.
// The helper clicks, asks the server for a whole room frame ({op:"sync"} - the op a page uses when
// it notices a missing round, lobby.mjs syncSeat), and reads the clock off that NEW object. A pause
// makes the new frame say "held", so the loop toggles again; only "running" from a new frame stops.
export async function peaceState(page) {
  return page.evaluate(() => {
    const cur = window.__chq.room() || {};
    const block = cur.peace;
    return block ? { active: block.active === true, units: Number(block.units), by: block.by || null, clock: cur.clock || null } : null;
  });
}

// AC2: no toggle from under a dialog. Close it if it is open, and fail LOUDLY if it will not close;
// the clock click itself is never wrapped in a .catch, for the same reason.
async function clearDialogs(page) {
  const open = () => page.evaluate(() => {
    const el = document.querySelector("#dialog");
    return Boolean(el && !el.classList.contains("hidden") && el.getAttribute("aria-hidden") !== "true");
  });
  if (!(await open())) return { closed: false };
  const close = page.locator("#dialogClose");
  if ((await close.count()) < 1) throw new Error("a dialog covers the clock and there is no #dialogClose to close it");
  await close.first().click();
  await page.waitForFunction(() => {
    const el = document.querySelector("#dialog");
    return !el || el.classList.contains("hidden") || el.getAttribute("aria-hidden") === "true";
  }, null, { timeout: 5000 });
  if (await open()) throw new Error("a dialog still covers the clock after #dialogClose - refusing to toggle blind");
  return { closed: true };
}

// AC1/AC3: prove the start by a frame received after the click, and report the toggle count.
export async function ensurePeaceClock(page, { tries = 4, frameTimeout = 6000 } = {}) {
  let toggles = 0;
  for (let i = 1; i <= tries; i += 1) {
    await clearDialogs(page);
    // The room object the page holds BEFORE the click. A new object after this point is a frame the
    // page received after the click - identity, not contents, is the test.
    await page.evaluate(() => { window.__clockProbe = window.__chq.room() || null; });
    await page.click("#clockBtn");            // no .catch: a swallowed click is what this card is about
    // Ask for a whole room frame, so the reading comes from a frame unambiguously newer than the
    // click (the op is queued behind it on the same socket).
    await page.evaluate(() => window.__chq.send({ op: "sync" }));
    let clock = null;
    try {
      await page.waitForFunction(() => {
        const cur = window.__chq.room();
        return Boolean(cur) && cur !== window.__clockProbe;
      }, null, { timeout: frameTimeout, polling: 60 });
    } catch {
      // Fall through: the read below still reports whatever the page holds, and the verdict says so.
    }
    clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
    toggles = i;
    if (clock === "running") {
      const verdict = { running: true, toggles, clock, proof: "a room frame received after the click reads running" };
      console.log("[peace-clock] " + JSON.stringify(verdict));
      return verdict;
    }
    console.log("[peace-clock] toggle " + i + " left the room " + JSON.stringify(clock) + " - toggling again");
  }
  const clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
  const verdict = { running: false, toggles, clock, proof: "no frame received after a click read running" };
  console.log("[peace-clock] " + JSON.stringify(verdict));
  return verdict;
}

export async function waitForPeaceElapsed(page, { timeout = 180000, poll = 250 } = {}) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    const state = await peaceState(page);
    if (!state || state.active !== true) return { elapsed: true, waited: Date.now() - started, units: state ? state.units : null };
    last = state.units;
    if (Number.isFinite(last) && last <= 0) return { elapsed: true, waited: Date.now() - started, units: last };
    await new Promise((resolve) => setTimeout(resolve, poll));
  }
  return { elapsed: false, waited: Date.now() - started, units: last };
}
