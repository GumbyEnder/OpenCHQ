// PB-569: the mandatory peace is a REAL-TIME window, not a round count.
//
// 1986 opens with peace.mandatoryUnits 7646 at 59.17 units/s (config/game.json, PB-507), so
// Begin Hostilities is refused for ~130 s of wall time; 2023 opens at 300 s. Legs that pressed
// the button on the first frame graded the refusal as a product failure. `peace.units` is the
// live counter the War panel draws; the button enables at 0, while `active` stays true until a
// seat breaks it.
export async function peaceState(page) {
  return page.evaluate(() => {
    const block = (window.__chq.room() || {}).peace;
    return block ? { active: block.active === true, units: Number(block.units), by: block.by || null } : null;
  });
}

// A held room sends no frames, so the page's `clock` reads the last frame it got: a leg that trusts
// it can click "play" on a page that still says "running" and pause a running room instead. The
// counter moving is the only proof the clock is running, so toggle and look for movement.
export async function ensurePeaceClock(page, { tries = 4, settle = 1600 } = {}) {
  let previous = (await peaceState(page) || {}).units;
  for (let i = 0; i < tries; i += 1) {
    const state = await peaceState(page);
    const before = state ? state.units : null;
    await page.click("#clockBtn").catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, settle));
    const after = (await peaceState(page) || {}).units;
    if (Number.isFinite(before) && Number.isFinite(after) && after < before) {
      return { running: true, units: after, previous };
    }
    previous = after;
  }
  return { running: false, units: previous, previous };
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
