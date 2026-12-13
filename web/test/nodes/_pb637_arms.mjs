// PB-637 arms - the round-0 frame a seat is handed, and the delta that has to carry the next thing
// it learns. Shared by the suite node (web/test/nodes/pb637_first_frame.mjs) and by the standalone
// probe (web/test/probes/pb637_first_frame_probe.mjs), so the mutant battery grades the same code
// the suite runs.
//
// Arm (a) FIRST FRAME == SETTLED VIEW.   The first frame a seat is handed must be the view a sync
//        returns for the same room state. A frame built before the deal/fog settles leaves the page
//        with a board the server will never describe again: no delta can repair it, because a view
//        that changes without the round changing can only ship as a whole frame, and the page has
//        no way to ask for one it did not notice it missed.
// Arm (b) A PIECE THAT ENTERS VIEW ARRIVES BY DELTA.   After a round-0 frame, walk a blue piece one
//        step toward a red objective so a red piece enters sight. It must arrive in the DELTA of the
//        round the walker actually steps - not behind a whole frame - and it must be the one piece
//        that came into sight. (PB-670: a metered land piece fills on the round it is ordered and
//        steps on the next one, so the sample is that later round; the assertion is the same.)
// Arm (c) NO FOG LEAK.   Every red piece on any frame or delta must be legitimately visible: sight
//        (a blue piece within sightCells of it) or one of the two paid doors (intel / satellite).
//        A red piece nobody can see must never be on the wire.
//
// The one number this card was filed on: at 1918 the blue seat sees 10 of the 23 red pieces at
// round 0. The pieces it does not see are two idle submarines and eleven land pieces beyond the sight
// ring - legitimately off the wire, and the leak arm is what keeps them off it.

// config/game.json sightCells, READ from the config the runner hands us - never assumed. The suite
// passes the loaded game config on ctx, and the standalone probe passes the same object; 8 is only
// the row this card was measured at, so a retune moves the ring instead of reddening a stale test.
function sightRing(ctx) {
  const value = Number(ctx && ctx.config && ctx.config.sightCells);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("PB-637: ctx.config carries no sightCells, so the sight ring cannot be read");
  }
  return value;
}

const cheb = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

function parts(view) {
  return {
    round: view.round,
    clock: view.clock,
    pieces: (view.pieces || []).map((piece) => [
      piece.id, piece.x, piece.y, piece.side, piece.domain, piece.kind ?? "",
      piece.state ?? "", piece.source ?? "",
    ]).sort(),
    sites: (view.sites || []).map((site) => [site.id, site.owner ?? null]).sort(),
    seat: view.seat ? [view.seat.cash, view.seat.fuel, view.seat.payIn] : null,
    peace: view.peace ? Boolean(view.peace.active) : null,
  };
}

// The same shape, plus the first field that differs, so a red names its cause instead of its size.
function shape(view) {
  return JSON.stringify(parts(view));
}

function firstDifference(a, b) {
  const left = parts(a); const right = parts(b);
  for (const key of Object.keys(left)) {
    const one = JSON.stringify(left[key]); const two = JSON.stringify(right[key]);
    if (one === two) continue;
    if (key === "pieces" || key === "sites") {
      const inA = new Set((left[key] || []).map((row) => JSON.stringify(row)));
      const inB = new Set((right[key] || []).map((row) => JSON.stringify(row)));
      const onlyA = [...inA].filter((row) => !inB.has(row)).slice(0, 8);
      const onlyB = [...inB].filter((row) => !inA.has(row)).slice(0, 8);
      return key + ": first-only " + JSON.stringify(onlyA) + " settled-only " + JSON.stringify(onlyB);
    }
    return key + ": first " + one + " settled " + two;
  }
  return "no field differs (order only)";
}

const ids = (view) => new Set((view.pieces || []).map((piece) => piece.id));

// One room per seat, on its own account and socket, closed again by the caller.
async function openRoom(ctx, era, side = "blue") {
  // One fresh account per room: the suite shares one store across every node and this arm opens
  // 1918 twice, so a fixed name is taken the second time (register Frame6371918 -> "That name is
  // taken"). The suffix is per call, so a re-run in the same store cannot collide either.
  const account = await ctx.register("Frame637" + era + Math.floor(Math.random() * 1000000));
  const sock = ctx.socket(account.token);
  await new Promise((resolve, reject) => {
    if (sock.ws.readyState === 1) return resolve();
    sock.ws.addEventListener("open", () => resolve());
    sock.ws.addEventListener("error", reject);
  });
  await sock.wait((m) => m.op === "welcome", "welcome");
  sock.send({ op: "bot", era, side });
  const first = await sock.wait((m) => m.op === "room" && m.room && Number(m.room.round) === 0,
    "the first round-0 frame");
  if (!first.room) throw new Error("PB-637: the " + era + " room opened without a seat view");
  return { sock, first: first.room };
}

// ctx.socket's wait is run.mjs's own 2 s message wait (waitFor), which a sync answers at once.
function syncAt(sock, round) {
  const from = sock.box.length;
  sock.send({ op: "sync" });
  return sock.wait((m) => m.op === "room" && m.room && Number(m.room.round) === Number(round),
    "the settled view at round " + round, from);
}

function leakRows(view, where, SIGHT) {
  const blue = (view.pieces || []).filter((piece) => piece.side === "blue");
  const rows = [];
  for (const piece of (view.pieces || []).filter((p) => p.side === "red")) {
    if (piece.source === "intel" || piece.source === "satellite") continue; // the paid doors
    const near = blue.filter((own) => cheb(own, piece) <= SIGHT);
    if (!near.length) rows.push(where + " red " + piece.id + " at " + piece.x + "," + piece.y + " source=" + (piece.source || "none"));
  }
  return rows;
}

export async function runArms(ctx, report = {}) {
  const fail = report.fail || (async (arm, detail) => { throw new Error("PB-637 " + arm + ": " + detail); });
  const pass = report.pass || (() => {});
  const SIGHT = sightRing(ctx);
  const leaks = [];

  // ---- (a) the first frame is the settled view, era by era --------------------------------
  for (const era of ["1918", "1942", "1986"]) {
    const { sock, first } = await openRoom(ctx, era);
    try {
      leaks.push(...leakRows(first, era + " first frame r" + first.round, SIGHT));
      const settled = await syncAt(sock, first.round);
      if (!settled || !settled.room) {
        await fail("(a)", era + " answered no settled view at round " + first.round);
        continue;
      }
      leaks.push(...leakRows(settled.room, era + " sync r" + settled.room.round, SIGHT));
      const got = shape(first);
      const want = shape(settled.room);
      if (got !== want) {
        const have = ids(first); const should = ids(settled.room);
        const missing = [...should].filter((id) => !have.has(id));
        const extra = [...have].filter((id) => !should.has(id));
        // The field this card was filed on, named first so the red says what it is rather than
        // leaving it at the end of a line: the frame built before the meters existed answered
        // `fuel: null` while the settled view answered 3000. JSON.stringify keeps null distinct
        // from 0, and the pair is only prepended when the two views actually disagree.
        const firstFuel = first.seat ? first.seat.fuel : undefined;
        const againFuel = settled.room.seat ? settled.room.seat.fuel : undefined;
        const fuelPair = firstFuel === againFuel ? ""
          : " fuel first=" + JSON.stringify(firstFuel) + " again=" + JSON.stringify(againFuel) + ";";
        await fail("(a)", era + ":" + fuelPair + " the first frame the seat is handed is not its settled view"
          + " (round " + first.round + ", first " + have.size + " pieces, settled " + should.size + " pieces"
          + ", missing " + JSON.stringify(missing.slice(0, 20)) + (missing.length > 20 ? "+" + (missing.length - 20) : "")
          + ", extra " + JSON.stringify(extra.slice(0, 20)) + "); field: " + firstDifference(first, settled.room));
        continue;
      }
      await pass("(a)", era + " first frame == settled view (" + ids(first).size + " pieces, round " + first.round + ")");
    } finally {
      sock.close();
    }
  }

  // ---- (b) a red piece that enters view on round 1 arrives through a delta alone ----------
  // An async wrapper, so a red (b) still falls through to (c): a fog leak trips (b)'s own sight
  // check, and the leaked rows it leaves behind are what (c) has to name.
  await (async () => {
    const { sock, first } = await openRoom(ctx, "1918");
    try {
      // Freeze the board and make the server's shadow match it, so the round-1 delta is taken
      // against exactly the board this seat holds - the frame a page that has been sitting on the
      // round-0 view holds.
      const settled = await syncAt(sock, first.round);
      const board = settled.room;
      const objective = board.capitals && board.capitals.red;
      if (!objective) {
        await fail("(b)", "the 1918 seat frame carries no red capital, so there is no objective to walk toward");
        sock.close();
        return;
      }
      const blueLand = (board.pieces || []).filter((piece) => piece.side === "blue" && piece.domain === "land");
      let walker = null;
      for (const piece of blueLand) {
        const d = cheb(piece, objective);
        if (d <= SIGHT) continue;
        if (!walker || d < walker.d) walker = { piece, d };
      }
      if (!walker) {
        await fail("(b)", "no blue land piece starts outside the red capital's sight ring, so no piece can walk in");
        sock.close();
        return;
      }
      // PB-762: the sight ring is the WALKER's own class radius, which for a land piece is five cells
      // (class 0, dist2 26) and not the retired eight. A single step toward an objective that starts
      // nine cells off therefore lands nowhere near the ring, so the walker is ordered to the
      // objective itself and the watch below covers the rounds it needs - the assertion is unchanged:
      // the red piece enters view on a DELTA, not a whole frame.
      const step = { x: objective.x, y: objective.y };
      const before = ids(board);
      sock.box.length = 0;
      sock.send({ op: "order", piece: walker.piece.id, to: step });
      sock.send({ op: "speed", speed: 6 });
      sock.send({ op: "run" });

      const enteredBy = (message) => message.op === "delta" && message.delta &&
        (message.delta.pieces || []).some((piece) => piece.side === "red" && !before.has(piece.id));
      const seen = [];
      const until = Date.now() + 60000;
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        for (const message of sock.box.splice(0)) {
          if (message.op === "delta" && message.delta) seen.push({ op: "delta", round: Number(message.delta.round), delta: message.delta });
          else if (message.op === "room" && message.room) seen.push({ op: "room", round: Number(message.room.round), room: message.room });
        }
        if (seen.some(enteredBy)) break;
      }

      // PB-670: a metered land piece takes NO step in the round it is ordered - that round is its
      // fill - so the red piece enters view one round later than the pre-PB-670 trace. PM 14598 (3)
      // allows the later sample; what must not move is the assertion: the entry rides a DELTA, not
      // a whole frame, and it is a piece the round-0 view did not have.
      const deltaOne = seen.find(enteredBy);
      const entryRound = deltaOne ? deltaOne.round : null;
      const framesAtOne = seen.filter((m) => m.op === "room" && entryRound !== null && m.round >= entryRound);
      if (!deltaOne) {
        await fail("(b)", "no round produced a delta carrying a red piece the round-0 view did not have"
          + " (saw " + JSON.stringify(seen.map((m) => m.op + ":" + m.round)) + ")");
        sock.close();
        return;
      }
      if (framesAtOne.length) {
        await fail("(b)", "round " + entryRound + " also shipped whole frame(s) at " + JSON.stringify(framesAtOne.map((m) => m.round))
          + ", so the delta was not the only path");
        sock.close();
        return;
      }
      // The merged board: the round-0 view plus that delta.
      const merged = {
        ...board,
        round: deltaOne.round,
        pieces: [...new Map((board.pieces || []).map((p) => [p.id, p])).values()],
      };
      const byId = new Map(merged.pieces.map((piece) => [piece.id, piece]));
      for (const piece of deltaOne.delta.pieces || []) byId.set(piece.id, piece);
      for (const id of deltaOne.delta.gone || []) byId.delete(id);
      merged.pieces = [...byId.values()];
      leaks.push(...leakRows(merged, "1918 r" + entryRound + " merged", SIGHT));

      const entered = (deltaOne.delta.pieces || []).filter((piece) => piece.side === "red" && !before.has(piece.id));
      if (!entered.length) {
        await fail("(b)", "the round-" + entryRound + " delta carried no red piece the round-0 view did not have"
          + " (delta pieces " + JSON.stringify((deltaOne.delta.pieces || []).map((p) => p.id).slice(0, 12)) + ")");
        sock.close();
        return;
      }
      // The sight ring is (c)'s property, and (c) grades it on EVERY frame and delta this run
      // built. Checking it here as well would make one leak red two arms (measured: M-2-fog-leak
      // reddened (b) on a leaked delta before (c) could name the leak), so (b) grades the path -
      // a delta, no whole frame, a piece the round-0 view did not have - and nothing else.
      await pass("(b)", "the round-" + entryRound + " delta alone carried " + JSON.stringify(entered.map((p) => p.id))
        + " into view after the round-0 frame (" + walker.piece.id + " walked " + walker.piece.x + "," + walker.piece.y + " -> " + step.x + "," + step.y + ")");
    } finally {
      sock.close();
    }
  })();

  // ---- (c) no fog leak: every red piece on the wire is one this seat can see --------------
  if (leaks.length) await fail("(c)", "a red piece outside the view reached the wire: " + JSON.stringify(leaks.slice(0, 10)));
  else await pass("(c)", "no red piece outside the sight ring or a paid door rode any frame or delta");
}
