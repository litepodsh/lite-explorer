import type { TransitionConfig } from "svelte/transition";

/** Rows only animate right after a folder opens or closes. Rows that mount or unmount
 *  while scrolling (the list is virtualized) or when the listing loads appear at once. */
let motion: { kind: "expand" | "collapse"; until: number } | null = null;

export function markTreeMotion(kind: "expand" | "collapse") {
  motion = { kind, until: performance.now() + 80 };
}

function animates(kind: "expand" | "collapse"): boolean {
  if (!motion || motion.kind !== kind || performance.now() > motion.until) return false;
  if (document.documentElement.dataset.reduceEffects === "true") return false;
  return !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Same curve and length as the slide of the rows below (`.file-row` transform transition),
 *  so the folder's contents and the rest of the list move as one piece. */
export const TREE_DURATION = 240;
function emphasized(t: number): number {
  // cubic-bezier(0.2, 0, 0, 1), approximated.
  return 1 - Math.pow(1 - t, 3.2);
}

const NONE: TransitionConfig = { duration: 0 };

type TreeMotionParams = {
  enabled?: boolean;
  /** Distance (px) from the row to the folder it belongs to. */
  offset?: number;
};

/** Rows sit under the others (z-index -1 inside the isolated row group) while moving, so they
 *  slide out from under their folder and back beneath it.
 *  Opening: rows unfold out from under their folder while the rows below slide down.
 *  `translate` composes with the `transform` that positions the virtualized row. */
export function treeEnter(_node: Element, { enabled = true, offset = 0 }: TreeMotionParams = {}): TransitionConfig {
  if (!enabled || offset <= 0 || !animates("expand")) return NONE;
  return {
    duration: TREE_DURATION,
    easing: emphasized,
    css: (t) => `opacity: ${Math.min(1, t * 1.6)}; translate: 0 ${-(1 - t) * offset}px; z-index: -1;`,
  };
}

/** Closing: rows fold back up into their folder, in step with the rows below sliding up. */
export function treeExit(_node: Element, { enabled = true, offset = 0 }: TreeMotionParams = {}): TransitionConfig {
  if (!enabled || offset <= 0 || !animates("collapse")) return NONE;
  return {
    duration: TREE_DURATION,
    easing: emphasized,
    // Svelte runs outros from t = 1 down to 0.
    css: (t) => `opacity: ${Math.max(0, t * 1.6 - 0.6)}; translate: 0 ${-(1 - t) * offset}px; z-index: -1; pointer-events: none;`,
  };
}
