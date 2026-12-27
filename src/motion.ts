import { Animated, LayoutAnimation, createMotion, reduceMotion, signal, type Motion, type ViewStyle } from "nsh";
import { isMobile } from "./platform";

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
    "transition-colors duration-180 ease-out motion-reduce:transition-none",
  cardHover:
    "transition-colors duration-240 ease-out motion-reduce:transition-none",
  iconButtonPress:
    "transition-colors duration-180 ease-out motion-reduce:transition-none",
  popupStarting: "opacity-0 -translate-y-1 motion-reduce:translate-y-0",
  popupEnding: "opacity-0",
} as const;

/** Critically damped UI spring style (damping ratio ~1.0, zero bounce) for pressable controls & cards. */
export function springTransformStyle(stiffness = 520, damping = 46): ViewStyle {
  if (reduceMotion()) {
    return {
      transitionProperty: "opacity, background-color, border-color",
      transitionDuration: "120ms",
      transitionTimingFunction: "ease-out",
    };
  }
  return {
    transitionProperty: "transform, opacity, background-color, border-color, box-shadow",
    transitionTimingFunction: `spring(${stiffness}, ${damping})`,
  };
}

/** Reactive scroll offset (y) of the active page for scroll-edge FloatingNav legibility. */
export const pageScrollY = signal(0);

export function updatePageScroll(y: number): void {
  const next = Math.max(0, y);
  if (Math.abs(next - pageScrollY()) >= 1 || (next === 0 && pageScrollY() !== 0)) {
    pageScrollY.set(next);
  }
}

export function resetPageScroll(): void {
  if (pageScrollY() !== 0) pageScrollY.set(0);
}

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
  if (reduceMotion() || isMobile) {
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
    initial: isMobile ? { opacity: 1, translateY: 0 } : { opacity: 0, translateY: 8 },
  });
}
