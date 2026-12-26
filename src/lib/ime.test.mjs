import test from "node:test";
import assert from "node:assert/strict";
import { createImeGuard, isImeKeyEvent } from "./ime.js";

test("taiwan-tender IME guard ignores Enter during composition and Safari grace window", () => {
  let clock = 1000;
  const guard = createImeGuard({ now: () => clock, graceMs: 100 });
  let submitted = 0;

  assert.equal(isImeKeyEvent({ nativeEvent: { isComposing: true } }), true);
  assert.equal(isImeKeyEvent({ keyCode: 229 }), true);

  guard.onCompositionStart();
  assert.equal(
    guard.handleEnterKeyDown({ key: "Enter", keyCode: 229 }, () => { submitted++; }),
    false,
  );
  assert.equal(submitted, 0);

  guard.onCompositionEnd();
  clock += 10;
  assert.equal(
    guard.handleEnterKeyDown({ key: "Enter", isComposing: false, keyCode: 13 }, () => { submitted++; }),
    false,
  );
  assert.equal(submitted, 0);

  clock += 120;
  assert.equal(
    guard.handleEnterKeyDown({ key: "Enter", isComposing: false, keyCode: 13 }, () => { submitted++; }),
    true,
  );
  assert.equal(submitted, 1);
});
