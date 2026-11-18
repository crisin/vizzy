// Checks for the undo stack in undo.ts — plain Node, no test framework:
//   node src/ui/undo.test.ts
import assert from "node:assert/strict";
import { UNDO_MS, UndoStack } from "./undo.ts";

const log: string[] = [];
const back = (what: string) => () => log.push(what);

// two deletions in a row: both can be taken back, newest first
{
  const s = new UndoStack();
  s.offer("Cue 1 gelöscht", back("cue1"), 0);
  s.offer("Cue 2 gelöscht", back("cue2"), 1000);
  assert.deepEqual(s.view(1500), { msg: "Cue 2 gelöscht", more: 1 });
  s.take(1500)?.();
  assert.deepEqual(s.view(1600), { msg: "Cue 1 gelöscht", more: 0 });
  s.take(1600)?.();
  assert.deepEqual(log, ["cue2", "cue1"]);
  assert.equal(s.view(1700), null);
  assert.equal(s.take(1700), null);
}

// each offer has its own eight seconds: a later one does not keep an
// earlier one alive (its deletion may have become real in the meantime)
{
  const s = new UndoStack();
  s.offer("Modell entfernt", back("model"), 0);
  s.offer("Regel gelöscht", back("rule"), 6000);
  assert.equal(s.nextExpiry(), UNDO_MS);
  assert.deepEqual(s.view(UNDO_MS + 1), { msg: "Regel gelöscht", more: 0 });
  assert.equal(s.nextExpiry(), 6000 + UNDO_MS);
  // …and taking back the newest never reaches past it to an expired one
  log.length = 0;
  s.take(UNDO_MS + 1)?.();
  assert.deepEqual(log, ["rule"]);
  assert.equal(s.take(UNDO_MS + 2), null);
}

// an offer nobody took is gone when its time is up
{
  const s = new UndoStack();
  s.offer("Pool gelöscht", back("pool"), 0);
  assert.equal(s.take(UNDO_MS), null);
  assert.equal(s.nextExpiry(), null);
}

console.log("undo: ok");
