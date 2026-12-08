import { Animated, LayoutAnimation, createMotion, reduceMotion, type Motion } from "nsh";

/** App-wide motion duration tokens in milliseconds (per NSH Design Guides). */
export const MOTION = {
  instant: 120,
  fast: 180,
  base: 240,
  slow: 360,
  slower: 500,
} as const;

/** Spring presets tuned for Apple Liquid Glass floating surfaces and cards. */
export const SPRING = {
  snappy: { stiffness: 460, damping: 32, mass: 1 },
  gentle: { stiffness: 320, damping: 28, mass: 1 },
  sheet: { stiffness: 520, damping: 36, mass: 1 },
} as const;

/** Shared Tailwind transition class helpers respecting reduced motion. */
export const MOTION_CLASS = {
  controlHover: "transition-colors duration-120 ease-out motion-reduce:transition-none",
  controlPress:
    "transition-all duration-180 ease-out active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100",
  cardHover:
    "transition-all duration-240 ease-out active:scale-[0.985] motion-reduce:transition-none motion-reduce:active:scale-100",
  iconButtonPress:
    "transition-all duration-180 ease-out active:scale-[0.94] motion-reduce:transition-none motion-reduce:active:scale-100",
  popupStarting: "opacity-0 scale-95 -translate-y-1",
  popupEnding: "opacity-0 scale-95",
} as const;

/** Returns duration in ms or 0 when the system asks for reduced motion. */
export function motionDuration(ms: number): number {
  return reduceMotion() ? 0 : ms;
}

/** Triggers a native ease-in-out layout transition before a state change. */
export function layoutEase(): void {
  if (!reduceMotion()) {
    LayoutAnimation.easeInEaseOut();
  }
}

/** Triggers a native spring layout transition before filter/panel resize. */
export function layoutSpring(): void {
  if (!reduceMotion()) {
    LayoutAnimation.spring();
  }
}

/** Plays a staggered upward fade reveal across a list of UI-thread motion handles. */
export function playStaggerEntrance(handles: Motion[], delayMs = 40): void {
  if (handles.length === 0) return;
  if (reduceMotion()) {
    for (const h of handles) {
      h.opacity.set(1);
      h.translateY.set(0);
    }
    return;
  }
  const anims = handles.map((h) => {
    h.opacity.set(0);
    h.translateY.set(14);
    return h.animation({
      duration: MOTION.base,
      keyframes: [
        { opacity: 0, translateY: 14, easing: "easeOut" },
        { opacity: 1, translateY: 0 },
      ],
    });
  });
  void Animated.stagger(delayMs, anims).start();
}

/** Creates an entrance motion controller configured for page transitions. */
export function createPageMotion(): Motion {
  return createMotion({
    initial: { opacity: 0, translateY: 8 },
  });
}
