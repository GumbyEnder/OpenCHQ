// The token the suite's own server holds (web/test/run.mjs sets OPENCHQ_TEST_TOKEN for the server it
// spawns). It is a fixture, not a secret: it only ever reaches a throwaway local server, and a
// deployed host sets its own value. Keeping it in one module is what lets the node pin drive the real
// /api/register route instead of guessing at the header contract.
export const LOCAL_TEST_TOKEN = "openchq-local-suite-token-1";
