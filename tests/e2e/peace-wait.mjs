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
//
// PB-578 (PM 13216 AC1), the 5/5 proof: the click's own op can land one frame LATE - measured on
// PB-577, a hold reached the room after the sync queued behind it, the first frame still read
// "running", and the 4/4 helper called a pause a start. So the helper now takes TWO frames:
//   1. click;                            2. first {op:"sync"}; wait for a new room object;
//   3. settle 250 ms;                    4. second {op:"sync"} from a fresh probe object;
//   5. require a FURTHER new object and read `clock` from that frame. No second frame = no proof.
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
  return ensureClockState(page, "running", { tries, frameTimeout });
}

// The symmetric control for the other direction: hold the clock for a still-board measurement, and
// prove THAT by state too. PB-569 4/4: the war's money arms read the seat's cash before and after a
// purchase, and peace pays 500/s while the clock runs (T-035), so a running board shrank the delta
// measured on a live leg (92500 -> 74050 where the roster price is 20000: 1550 of income landed
// between the two reads). A hold, proved the same way as the start, is what those arms need.
export async function ensurePeaceHeld(page, { tries = 4, frameTimeout = 6000 } = {}) {
  return ensureClockState(page, "held", { tries, frameTimeout });
}

async function ensureClockState(page, want, { tries, frameTimeout }) {
  let toggles = 0;
  for (let i = 1; i <= tries; i += 1) {
    await clearDialogs(page);
    // The room object the page holds BEFORE the click. A new object after this point is a frame the
    // page received after the click - identity, not contents, is the test.
    await page.evaluate(() => { window.__clockProbe = window.__chq.room() || null; });
    await page.click("#clockBtn");            // no .catch: a swallowed click is what this card is about
    // Frame 1: ask for a whole room frame, so the reading comes from a frame unambiguously newer than
    // the click (the op is queued behind it on the same socket).
    await page.evaluate(() => window.__chq.send({ op: "sync" }));
    let firstFrame = false;
    try {
      await page.waitForFunction(() => {
        const cur = window.__chq.room();
        return Boolean(cur) && cur !== window.__clockProbe;
      }, null, { timeout: frameTimeout, polling: 60 });
      firstFrame = true;
    } catch {
      // Fall through: the verdict below says the frame was never seen.
    }
    // Frame 2 (PB-578): the click's op can land one frame late, so frame 1 can still carry the state
    // from BEFORE the click. Settle past it, take a fresh probe, ask again, and require a FURTHER new
    // object - the clock is read from THAT frame, and a missing second frame is not a pass.
    await new Promise((resolve) => setTimeout(resolve, 250));
    await page.evaluate(() => { window.__clockProbe = window.__chq.room() || null; });
    await page.evaluate(() => window.__chq.send({ op: "sync" }));
    let secondFrame = false;
    try {
      await page.waitForFunction(() => {
        const cur = window.__chq.room();
        return Boolean(cur) && cur !== window.__clockProbe;
      }, null, { timeout: frameTimeout, polling: 60 });
      secondFrame = true;
    } catch {
      // Fall through: a verdict without a second frame is a failure, not a reading.
    }
    const clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
    toggles = i;
    if (secondFrame && clock === want) {
      const verdict = {
        running: want === "running", clock, toggles, want, firstFrame, secondFrame,
        proof: "two room frames received after the click; the second reads " + want,
      };
      console.log("[peace-clock] " + JSON.stringify(verdict));
      return verdict;
    }
    if (secondFrame) {
      console.log("[peace-clock] toggle " + i + " left the room " + JSON.stringify(clock) + " (want " + want + ") - toggling again");
    } else {
      console.log("[peace-clock] toggle " + i + ": no second frame after the click (clock " + JSON.stringify(clock)
        + ", want " + want + ") - toggling again");
    }
  }
  const clock = await page.evaluate(() => (window.__chq.room() || {}).clock || null);
  const verdict = {
    running: clock === "running", clock, toggles, want, firstFrame: false, secondFrame: false,
    proof: "no second room frame received after a click read " + want,
  };
  console.log("[peace-clock] " + JSON.stringify(verdict));
  return verdict;
}

// The wait keeps the window MOVING: measured on this box, a live two-seat 1986 room pauses ~21.5 s
// after a start (units frozen at 7646-1270 for the rest of a 180 s wait, twice independently), and a
// stalled counter can never reach 0. So the wait does not just poll - when the counter stops falling
// while the peace is still on, it re-proves the clock by state (ensurePeaceClock) and carries on,
// counting the restarts. A wait that cannot restart fails with the freeze on the record.
export async function waitForPeaceElapsed(page, { timeout = 300000, poll = 250, keepRunning = true } = {}) {
  const started = Date.now();
  let last = null;
  let restarts = 0;
  let stillSince = Date.now();
  let lastValue = null;
  while (Date.now() - started < timeout) {
    const state = await peaceState(page);
    if (!state || state.active !== true) return { elapsed: true, waited: Date.now() - started, units: state ? state.units : null, restarts };
    last = state.units;
    if (Number.isFinite(last) && last <= 0) return { elapsed: true, waited: Date.now() - started, units: last, restarts };
    if (keepRunning) {
      if (lastValue !== null && Number.isFinite(last) && Number.isFinite(lastValue) && last < lastValue - 0.01) {
        stillSince = Date.now();
      }
      lastValue = last;
      if (Date.now() - stillSince > 2500) {
        const again = await ensurePeaceClock(page);
        restarts += 1;
        console.log("[peace-wait] the counter stalled at " + last + " for " + Math.round((Date.now() - stillSince) / 1000)
          + "s - re-proved the clock (" + JSON.stringify(again) + "), restart " + restarts);
        stillSince = Date.now();
        lastValue = null;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, poll));
  }
  return { elapsed: false, waited: Date.now() - started, units: last, restarts };
}
