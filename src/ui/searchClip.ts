import { cleanup, effect, reduceMotion, signal } from "nsh";
import { isMobile } from "../platform";
import { stepSpring } from "./glassSpring";

/** Interruptible critically damped spring height reveal for search history & results. */
export function createSearchClip() {
  const measured = signal(0), expanded = signal(false), height = signal(0);
  const spring = { x: 0, v: 0 };
  let request = 0;
  effect(() => {
    const open = expanded(), goal = open ? measured() : 0;
    cancelAnimationFrame(request);
    request = 0;
    if (reduceMotion() || isMobile) {
      spring.x = goal;
      spring.v = 0;
      height.set(goal);
      return;
    }
    if (Math.abs(spring.x - goal) < 0.25 && Math.abs(spring.v) < 0.5) {
      spring.x = goal;
      spring.v = 0;
      height.set(goal);
      return;
    }
    // Critically damped response (zeta ~ 1.02) so dynamic height changes interrupt smoothly without overshoot.
    const mass = open ? 6 : 4, stiffness = open ? 560 : 340;
    const damping = 2.04 * Math.sqrt(stiffness * mass);
    const tuning = { omega: Math.sqrt(stiffness / mass), zeta: damping / (2 * Math.sqrt(stiffness * mass)) };
    let previous = 0;
    function advance(now: number) {
      request = 0;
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
