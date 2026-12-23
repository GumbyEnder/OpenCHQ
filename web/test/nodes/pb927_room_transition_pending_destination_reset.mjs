// PB-927 - the fourth command door is match-scoped in EFFECT: a destination armed in one match
// must not reach the wire in the next. Verified-first (this card): the room handler's transition
// branch does NOT clear `pendingDestination`, and that is safe - the door is inert across every
// transition the page can take, for two structural reasons this pin grades.
//
// The verify-first verdict (room 18549, AC1). `pendingDestination` is the fourth slot clearCommand
// disarms (app.js clearCommand) that the transition branch leaves armed. Unlike its three siblings
// (pendingTool / pendingLoad / pendingMission - PB-923), which the new match's FIRST click spends
// regardless of any selection, the destination door's only consumption path - the PB-843 branch -
// is gated on `selected`:
//
//     if (pendingDestination && selected && String(pendingDestination) === String(selected.id) ...
//
// and a transition nulls `selected` before the new match's first click can spend the door. The
// server answers every quit / leave / new-game with `{op:"room", room:null}` on the same socket
// BEFORE the new room view (lobby.mjs endRoom / leave / newGameOp->endRoom->startBot), and that
// null frame runs the PB-170 refresh - `selected = refreshSelection(room && piecesOnScreen(),
// selected)` - which finds no piece under a null room and returns null. So in the new match
// `selected` is null, the PB-843 gate cannot open, and the inherited door sits inert. A second
// layer backs it up: any piece-selection click clears the slot (`selected = intent.piece;` then
// `pendingDestination = null;`), so the first unit the player touches in the new match disarms the
// inherited door before it could ever be consumed. Measured live (tests/e2e/
// pb927-pending-destination-reset-live.mjs): arm at peace in 1986, Quit, new 1986 - `selected` is
// null, the door is inert, the first piece click clears it, and no op:"destination" frame leaves
// the page. The base build is safe; this card ships ZERO product bytes.
//
// This pin grades the two client-side layers that make the door inert, at the source:
//   (pb927-destination-consumption-not-gated)  the PB-843 consumption gate lost its `selected`
//     guard - a stale door could be spent by a click with no fresh selection (and would throw on a
//     null `selected`), which is the leak this card verified away;
//   (pb927-destination-not-cleared-on-select)  the piece-selection path no longer clears the slot -
//     the inherited door would survive the first selection and ride into the next click.
// The upstream guarantees - the server's room:null-first ordering and the PB-170 refresh nulling
// `selected` on the null frame - are graded by their own cards (the transition branch by the
// PB-923 pin, the refresh by PB-170); this pin keeps PB-927's own two layers honest for the suite.
//
// Failure arms, named for the mutant battery
// (web/test/mutants/pb927_room_transition_pending_destination_reset_mutants.py).
import { readFileSync } from "node:fs";

export const name = "pb927-room-transition-pending-destination-guard";

const APP = new URL("../../public/app.js", import.meta.url);

// Layer 1 - the consumption gate. The PB-843 branch is the ONLY place an armed destination is spent
// on the wire; its guard must keep `selected` in the conjunction so a door inherited across a
// transition (where `selected` is null) cannot open. Stated exactly as app.js carries it.
const GATE = "if (pendingDestination && selected && String(pendingDestination) === String(selected.id)";

// Layer 2 - the selection clear. The piece-selection path is the single seam that points `selected`
// at a clicked piece; it must disarm the inherited door in the same breath, so the first selection
// in a new match clears whatever the old match left armed. Stated exactly as app.js carries it.
const SELECT_CLEAR = "selected = intent.piece;\n    pendingDestination = null;";

function indexOfOnce(haystack, needle) {
  const first = haystack.indexOf(needle);
  if (first === -1 || haystack.indexOf(needle, first + needle.length) !== -1) return -1;
  return first;
}

export async function run() {
  const src = readFileSync(APP, "utf8");
  const fails = [];

  // Layer 1: the gate carries the `selected` guard, exactly once.
  if (indexOfOnce(src, GATE) === -1) {
    fails.push("(pb927-destination-consumption-not-gated) the PB-843 consumption gate does not carry " +
      "the `selected` guard verbatim - a destination armed in one match could be spent by a click " +
      "with no fresh selection in the next (and would throw on a null `selected`)");
  }

  // Layer 2: the selection path clears the slot, exactly once.
  if (indexOfOnce(src, SELECT_CLEAR) === -1) {
    fails.push("(pb927-destination-not-cleared-on-select) the piece-selection path does not clear " +
      "`pendingDestination` beside `selected = intent.piece;` - a destination inherited across a " +
      "match transition would survive the first selection and ride into the next click");
  }

  if (fails.length) throw new Error("PB927_PIN FAIL: " + fails.join("; "));
}