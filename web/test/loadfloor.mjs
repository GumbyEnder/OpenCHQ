// PB-785: one producer for the load floor the suite was run at.
//
// The shipped floor is 10x (load_test.mjs DEFAULT_HEADROOM). OPENCHQ_LOAD_HEADROOM exists so a
// calibration run can pin a reading on a known-quiet box, and a suite run that inherited a lowered
// value used to print the same green stamp as a run at the shipped floor — the count was
// attributable to a tree, but not to a floor. So the summary names the floor and its source, and a
// run whose env lowers the floor below the shipped number cannot print WEB_OK.
//
// This module is the only place that decides either thing: run.mjs calls it, and
// web/test/nodes/pb785_load_floor.mjs grades it, so the entry point and the rule cannot drift.
//
// PB-803: it is also the only place that DEFINES the floor. web/test/nodes/load_test.mjs used to
// carry its own `DEFAULT_HEADROOM = 10` beside this one, which is the failure mode of any second
// pin: both can be edited together and still agree, so nothing reds when the floor moves. load_test
// now aliases this constant and defines no literal (web/test/nodes/pb803_load_floor_pins.mjs (a)
// reds by name if one comes back). gate-suite.sh reads the constant from here too.

export const SHIPPED_LOAD_FLOOR = 10;

// { floor, source } where source is "env" when OPENCHQ_LOAD_HEADROOM parses to a positive number.
// The parsing rule is load_test.mjs' own (Number(...) > 0 ? Number(...) : DEFAULT), kept in one
// shape so a value the leg ignores cannot be reported as the floor.
export function loadFloor(env = process.env) {
  const raw = env && env.OPENCHQ_LOAD_HEADROOM;
  const value = Number(raw);
  if (raw !== undefined && raw !== "" && Number.isFinite(value) && value > 0) {
    return { floor: value, source: "env" };
  }
  return { floor: SHIPPED_LOAD_FLOOR, source: "default" };
}

// "load floor 10x (source: default)" — the summary line PB-785 (b) puts beside the counts.
export function floorLine(env = process.env) {
  const { floor, source } = loadFloor(env);
  return "load floor " + floor + "x (source: " + source + ")";
}

// A run may stamp WEB_OK only at the shipped floor. Lowering it is a calibration reading, not a
// suite verdict, and the whole point of the stamp is that a reader can trust it.
export function webOkAllowed(env = process.env) {
  const { floor, source } = loadFloor(env);
  return source === "default" || floor >= SHIPPED_LOAD_FLOOR;
}

// The sentence a refused run prints instead of WEB_OK, naming the value it saw.
export function floorRefusal(env = process.env) {
  const { floor, source } = loadFloor(env);
  return "WEB_FLOOR_LOW: the load floor is " + floor + "x (source: " + source + "), below the shipped "
    + SHIPPED_LOAD_FLOOR + "x, so this run does not print WEB_OK";
}
