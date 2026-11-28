// PB-353: the fight sampler's strike witness.
//
// The live leg used to require the attacker in the SAME snapshot as the drop, so the contact round
// was discarded whenever our tank left the pieces list on that sample (10578: the tank vanished on
// the frame the defender's bar moved, the leg sat out 240 s and threw "no enemy strength loss").
//
// This module is the sampler, separated from the page so a grader can replay frames without a match
// (`combat-handcheck-witness.test.mjs`). It is tests-only and imports nothing:
//
//   - the witness is the tank's live sample when it is in the frame, and the PREVIOUS frame when it
//     is not: the target link it carried, or the defender inside `landRange` of its last-seen cell;
//   - a drop is held for one confirming sample, so a bar that goes down and back up
//     (100 -> 96 -> 100) is refused and named instead of graded as a strike;
//   - monotonic strength is required across the samples the leg saw for that piece;
//   - an attacker that leaves the list with nothing gradeable returns "attacker-gone" on that frame,
//     but that is an OBSERVATION, not the end of the leg (PB-359): the contact window is still open,
//     so the leg keeps feeding frames until the grading block runs or the window closes. A K-frame
//     tail (`goneFrames`) is available when a gate names one; 0 keeps the whole window.
const ROSE_BACK = "rose back";

// PB-359: the leg's per-frame decision, in one place so a mutant of the sampler's policy reds the
// frame test instead of a private copy of the loop. Only a graded strike stops the sampling; an
// attacker-gone frame is sampled past.
export function keepsSampling(step) {
  if (step.kind === "graded") return false;
  // A bounded tail (goneFrames K) spends out; with K=0 the window runs to its own deadline.
  if (step.kind === "attacker-gone" && step.gone && step.gone.continues === false) return false;
  return true;
}

// PB-353 re-cut: the land range is read from ONE literal - combat.landEngageCells.value - and a
// missing or non-numeric entry throws here, at load. The first cut read
// `config.combat.measured.value.landEngageCells`, where the key does not exist, and a silent `2`
// default supplied the number: right answer, fail-open read. The same shape would have hidden a hard-coded 4 from the
// frame test, because nothing observed the range the leg actually used.
export function landRangeFromConfig(config) {
  const entry = config && config.combat && config.combat.landEngageCells;
  const value = entry && entry.value;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("config.combat.landEngageCells.value must be a number; got "
      + JSON.stringify(value) + " - the land-range read has no default");
  }
  return value;
}

export function createWitness({ landRange, historyLimit = 40, goneFrames = 0 } = {}) {
  if (typeof landRange !== "number" || !Number.isFinite(landRange)) {
    throw new Error("createWitness: landRange must be a number, got " + JSON.stringify(landRange)
      + " - the sampler has no default range");
  }
  // PB-359: 0 is "keep the rest of the contact window"; a positive K stops sampling K frames after
  // the attacker leaves. Anything else is a caller bug, not a silent default.
  if (!Number.isInteger(goneFrames) || goneFrames < 0) {
    throw new Error("createWitness: goneFrames must be a non-negative integer, got "
      + JSON.stringify(goneFrames));
  }
  const previous = new Map(); // id -> strength at the prior sample
  const previousPos = new Map(); // id -> {x, y} at the prior sample
  const history = new Map(); // id -> [{round, strength}]
  const refusals = []; // drops seen but not gradeable, as named strings
  let lastTank = null; // the tank's last sample while it was in the list
  let pending = null; // a drop waiting for the next sample to confirm monotonicity
  let absentFrames = 0; // consecutive samples with the attacker out of the pieces list

  const monotonic = (id) => {
    const rows = history.get(id) || [];
    for (let i = 1; i < rows.length; i++) {
      if (Number(rows[i].strength) > Number(rows[i - 1].strength) + 1e-9) return false;
    }
    return true;
  };

  // One frame -> one decision. Call once per sample, in clock order.
  const observe = ({ round, pieces, you, tankId }) => {
    const rows = pieces || [];
    const tank = rows.find((q) => String(q.id) === String(tankId) && q.side === you) || null;

    for (const p of rows) {
      const seen = history.get(p.id) || [];
      seen.push({ round: Number(round), strength: Number(p.strength) });
      if (seen.length > historyLimit) seen.shift();
      history.set(p.id, seen);
    }

    if (pending) {
      const held = pending;
      const now = rows.find((q) => String(q.id) === String(held.enemy.id));
      if (now && Number(now.strength) > Number(held.after) + 1e-9) {
        refusals.push(held.enemy.id + " " + held.before + " -> " + held.after + " -> " + now.strength
          + " (" + ROSE_BACK + "; witness: " + held.witness + "; attacker present: " + held.attacker.present + ")");
        pending = null;
      } else {
        pending = null;
        return {
          kind: "graded",
          enemyNow: now || held.enemyAt,
          loss: {
            ...held,
            confirm: now
              ? { round: Number(round), strength: Number(now.strength) }
              : { round: Number(round), left: true },
            monotonic: monotonic(held.enemy.id),
          },
        };
      }
    } else {
      for (const p of rows) {
        const prev = previous.get(p.id);
        if (prev === undefined || !(Number(p.strength) < Number(prev)) || p.side === you) continue;
        if (!monotonic(p.id)) {
          refusals.push(p.id + " " + JSON.stringify((history.get(p.id) || []).slice(-4)) + " (history rose)");
          continue;
        }
        // Only a drop OUR tank caused counts. Its own sample is preferred; when it has already left
        // the list, its last-seen cell and the target link it carried are the witness.
        const witnessTank = tank || lastTank;
        if (!witnessTank) continue;
        const defenderWas = previousPos.get(p.id) || p;
        const linked = String(witnessTank.fighting) === String(p.id);
        const reach = maxCells(witnessTank, tank ? p : defenderWas) <= landRange;
        if (!linked && !reach) continue;
        const live = witnessTank === tank;
        pending = {
          round: Number(round), enemy: { id: p.id, kind: p.kind, at: { x: p.x, y: p.y } },
          enemyAt: p,
          before: prev, after: p.strength, delta: prev - p.strength,
          attacker: {
            id: witnessTank.id, kind: witnessTank.kind, strength: witnessTank.strength,
            facing: witnessTank.facing, fighting: witnessTank.fighting, present: live,
            // PB-358: the witness now carries the geometry the shipped fight reads - the attacker's
            // cell and class, and the defender's own facing/target link - so the leg can hand
            // damageFor the same pair the server fought instead of re-deriving the cell by hand.
            at: { x: witnessTank.x, y: witnessTank.y },
            side: witnessTank.side ?? null, domain: witnessTank.domain ?? null,
            lastSeen: live ? null : { x: lastTank.x, y: lastTank.y, round: lastTank.round },
          },
          witness: linked
            ? (live ? "the tank's target link names the defender"
              : "the target link carried from the tank's last frame names the defender")
            : (live ? "the tank is inside land range"
              : "the defender is inside land range of the tank's last-seen cell"),
          enemyEntrenched: p.entrenched === true,
          // PB-358: the defender's own facts, so the shipped fight can be recomputed rather than
          // guessed: its class (land/sea decides flank and shore rules) and the facing/target link
          // damageFor reads.
          enemySide: p.side ?? null,
          enemyDomain: p.domain ?? null,
          enemyFacing: p.facing ?? null,
          enemyFighting: p.fighting ?? null,
          samples: (history.get(p.id) || []).slice(-4),
        };
        break;
      }
    }

    if (pending) return { kind: "pending", pending };
    if (!tank) {
      absentFrames += 1;
      // PB-359: the contact window outlives the attacker. This frame is named so a leg that never
      // reaches the grading block can still say why, but the leg samples past it: the defender's bar
      // can move on a later frame (a second shooter, a delayed round) and that frame must grade.
      return {
        kind: "attacker-gone",
        gone: {
          round: Number(round), lastSeen: lastTank, absentFrames, goneFrames,
          continues: goneFrames === 0 || absentFrames <= goneFrames,
          why: "the tank is no longer in the pieces list and no witnessed strength drop was gradeable"
            + (goneFrames === 0 ? " on this frame; the contact window is still open"
              : " on this frame; sampling " + absentFrames + " of " + goneFrames + " tail frames"),
          refusals: refusals.slice(-4),
        },
      };
    }
    absentFrames = 0;
    for (const p of rows) {
      previous.set(p.id, p.strength);
      previousPos.set(p.id, { x: p.x, y: p.y });
    }
    lastTank = {
      id: tank.id, kind: tank.kind, x: tank.x, y: tank.y, strength: tank.strength,
      facing: tank.facing, fighting: tank.fighting, round: Number(round),
    };
    return { kind: "none", tank };
  };

  return {
    observe,
    get refusals() { return refusals.slice(); },
    get lastTank() { return lastTank; },
    get pending() { return pending; },
    get absentFrames() { return absentFrames; },
  };
}

// Chebyshev on the wrapped row, the same distance the board uses for engagement.
export function maxCells(a, b) {
  const raw = Math.abs(Number(a.x) - Number(b.x));
  const dx = Math.min(raw, 320 - raw);
  return Math.max(dx, Math.abs(Number(a.y) - Number(b.y)));
}
