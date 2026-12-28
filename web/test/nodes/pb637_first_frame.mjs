// PB-637: the round-0 frame a seat is handed, and the delta that has to carry what it learns next.
//
// What fails if this is removed / what this grades:
//   A seat's view is built per frame. If the frame is built before the seat's view settles - before
//   the deal, or before the round's own fog is applied - the page holds a board the server will
//   never describe again, and no delta can repair it: a view that changes while the round stays put
//   can only ship as a whole frame. The seat then sits on a board missing pieces until the next
//   FULL_EVERY frame, which is 20 rounds (lobby.mjs FULL_EVERY).
//   (a) the first frame a seat is handed IS the view a sync returns for the same room state, on
//       1918, 1942 and 1986 (the cold-war era). Measured at 7b6f151: 1918 31 pieces / 1942 43 /
//       1986 31 at peace, and the sync agrees piece for piece - INCLUDING the seat row, which is
//       where the card's one real field diff was: `fuel` read null on the first frame and 3000 on a
//       sync, because building the payload was what created the meter (view.mjs seatStatus).
//   (b) after a round-0 frame, a red piece that ENTERS view on round 1 arrives in the round-1
//       delta, with no whole frame in between. At 1918 the Berlin garrison (161,30) comes into view
//       when the nearest blue land piece steps toward it; the delta carries it.
//   (c) no fog leak: every red piece on the wire is within sightCells (8, config/game.json) of a
//       blue piece, or came through one of the two paid doors (intel / satellite). The 13 red
//       pieces the blue 1918 seat cannot see at round 0 - two idle submarines and eleven land
//       pieces beyond the ring - never ride a frame.
//
// The arms live in web/test/nodes/_pb637_arms.mjs so web/test/probes/pb637_first_frame_probe.mjs
// and the mutant battery grade the same code this node runs.

import { runArms } from "./_pb637_arms.mjs";

export const name = "pb637 first frame: the seat's first frame is its settled view, and a piece that enters view rides the delta";

// PB-1043: the arms open real rooms - _pb637_arms.mjs calls ctx.register and ctx.socket - so
// this is a wire pin: standalone under _only.mjs it declares the PB-1007 requiresWire class and
// gets run.mjs's own server lifecycle plus the full makeContext (config, register, socket).
// Without the declaration _only.mjs hands the bare helper ctx and sightRing throws on the
// missing ctx.config before a single arm runs. The export is inert in-suite.
export const requiresWire = true;

export async function run(ctx) {
  await runArms(ctx);
}
