import Lenis from "lenis";
import "lenis/dist/lenis.css";
import { prefersReducedMotion } from "./motion";

// Smooth wheel scrolling for the page (Lenis, same settings as the reference). Off under reduced
// motion. Kept on globalThis so hot reloads don't stack instances.
const g = globalThis as { __lenis?: Lenis | null };
g.__lenis ??= prefersReducedMotion()
  ? null
  : new Lenis({ autoRaf: true, lerp: 0.1, anchors: true, allowNestedScroll: true, stopInertiaOnNavigate: true });

/** Drops any glide in flight, so a route change's scroll jump isn't dragged back. */
export function haltScroll() {
  g.__lenis?.stop();
  g.__lenis?.start();
}
