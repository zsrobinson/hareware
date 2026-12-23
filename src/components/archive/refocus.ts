import { useRef } from "react";

/**
 * Where focus goes when the button pressed goes away with what it did, which
 * would leave a keyboard or a screen reader on nothing. `to(key)` as it is
 * pressed, and `ref(key)` on the button to have it once the pressed one has
 * gone. Someone who has moved on meanwhile keeps their place.
 */
export function useRefocus() {
  const wanted = useRef<{ key: string; pressed: Element | null }>(null);
  return {
    to: (key: string) => {
      wanted.current = { key, pressed: document.activeElement };
    },
    ref: (key: string) => (element: HTMLElement | null) => {
      if (!element || wanted.current?.key !== key) return;
      const held = document.activeElement;
      if (held === wanted.current.pressed || element.matches(":disabled"))
        return;
      wanted.current = null;
      if (!held || held === document.body)
        element.focus({ preventScroll: true });
    },
  };
}
