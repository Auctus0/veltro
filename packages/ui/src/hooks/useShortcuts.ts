import { useEffect, useRef } from "react";
import type { ShortcutBinding } from "../types.ts";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return target.isContentEditable;
}

function matchesShortcut(event: KeyboardEvent, binding: ShortcutBinding): boolean {
  const eventKey = event.key.toLowerCase();
  const targetKey = binding.key.toLowerCase();
  if (eventKey !== targetKey) return false;

  const modPressed = event.ctrlKey || event.metaKey;
  if (binding.mod !== undefined) {
    if (modPressed !== binding.mod) return false;
  } else if (binding.ctrl !== undefined) {
    if (event.ctrlKey !== binding.ctrl) return false;
  } else if (modPressed) {
    return false;
  }

  const expectShift = binding.shift ?? false;
  if (event.shiftKey !== expectShift) return false;

  const expectAlt = binding.alt ?? false;
  if (event.altKey !== expectAlt) return false;

  return true;
}

/**
 * Registers global keyboard shortcuts on `window`.
 * Shortcuts with `mod` / `ctrl` or `Escape` / function keys work reliably without stale closures.
 */
export function useShortcuts(bindings: ShortcutBinding[], enabled = true): void {
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  useEffect(() => {
    if (!enabled) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      const inEditable = isEditableTarget(event.target);

      for (const binding of bindingsRef.current) {
        if (binding.disabled) continue;
        if (inEditable && !binding.allowInInputs) continue;
        if (!matchesShortcut(event, binding)) continue;

        if (binding.preventDefault !== false) {
          event.preventDefault();
        }
        binding.handler(event);
        break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [enabled]);
}
