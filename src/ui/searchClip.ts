import { cleanup, effect, reduceMotion, signal } from "nsh";
import { stepSpring } from "./glassSpring";

/** glass-search.tsx's measured results clip, in native window coordinates. */
export function createSearchClip() {
  const measured = signal(0), expanded = signal(false), height = signal(0);
  const spring = { x: 0, v: 0 };
  let request = 0;
  effect(() => {
    const open = expanded(), goal = open ? measured() : 0;
    cancelAnimationFrame(request);
    if (reduceMotion() || (open && spring.x > 0.5 && Math.abs(spring.v) <= 0.5)) {
      spring.x = goal;
      spring.v = 0;
      height.set(goal);
      return;
    }
    const mass = open ? 7 : 4, stiffness = open ? 586 : 307;
    const tuning = { omega: Math.sqrt(stiffness / mass), zeta: 132 / (2 * Math.sqrt(stiffness * mass)) };
    let previous = 0;
    function advance(now: number) {
      const dt = previous ? Math.min((now - previous) / 1000, 1/30) : 1/60;
      previous = now;
      const moving = stepSpring(spring, goal, tuning, dt);
      height.set(Math.max(0, spring.x));
      if (moving) request = requestAnimationFrame(advance);
    }
    request = requestAnimationFrame(advance);
  });
  cleanup(() => cancelAnimationFrame(request));
  return { height, measured, expanded };
}
