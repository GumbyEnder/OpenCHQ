// PB-417 fixture (underscore = never counted in the suite): this node throws BEFORE it touches the
// ctx. Arm (b) of the PB-417 battery: the runner must read that as ONE_CTX_FAIL with rc 1 - a throw
// before the first assert is never ok, and never skip, which is how a skip-counting runner turned a
// broken pin into a green line.
export const name = "pb417_throws";

export async function run() {
  throw new Error("pb417 fixture: threw before its first assert");
}
