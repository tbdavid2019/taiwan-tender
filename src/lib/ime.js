import { useRef } from "react";

export function isImeKeyEvent(event) {
  if (!event) return false;
  return Boolean(
    event.isComposing ||
      event.nativeEvent?.isComposing ||
      event.keyCode === 229 ||
      event.nativeEvent?.keyCode === 229 ||
      event.which === 229,
  );
}

/**
 * Cross-browser IME composition guard for search inputs & <form> submission.
 * Handles both standard `isComposing`/`keyCode === 229` (Chrome/Firefox/Edge)
 * and macOS Safari where `compositionend` fires immediately before `keydown(Enter)`.
 */
export function createImeGuard({ now = () => Date.now(), graceMs = 100 } = {}) {
  let composing = false;
  let lastEndedAt = -Infinity;
  let blockNextSubmit = false;

  const inPostCompositionGrace = () => {
    const elapsed = now() - lastEndedAt;
    return elapsed >= 0 && elapsed < graceMs;
  };

  return {
    onCompositionStart() {
      composing = true;
      blockNextSubmit = false;
    },
    onCompositionEnd() {
      composing = false;
      lastEndedAt = now();
    },
    isComposing(event) {
      return composing || isImeKeyEvent(event) || inPostCompositionGrace();
    },
    handleEnterKeyDown(event, onConfirm) {
      if (!event || event.key !== "Enter") return false;
      if (composing || isImeKeyEvent(event) || inPostCompositionGrace()) {
        blockNextSubmit = true;
        return false;
      }
      blockNextSubmit = false;
      event.preventDefault?.();
      if (typeof onConfirm === "function") {
        onConfirm(event);
      }
      return true;
    },
    shouldIgnoreSubmit() {
      const blocked = blockNextSubmit || composing || inPostCompositionGrace();
      blockNextSubmit = false;
      return blocked;
    },
  };
}

export function useImeGuard(options) {
  const ref = useRef(null);
  if (!ref.current) {
    ref.current = createImeGuard(options);
  }
  return ref.current;
}
