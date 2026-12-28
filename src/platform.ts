import { platform, safeArea, windowSize } from "nsh";
import { Haptics } from "nsh/mobile";

/** True when running natively on iOS. */
export const isIOS = platform.os === "ios";

/** True when running natively on a mobile OS (iOS or Android). */
export const isMobile = platform.os === "ios" || platform.os === "android";

/** True when the UI should render in phone/compact touch layout (iPhone or narrow viewport <768pt). */
export function isMobileLayout(): boolean {
  return windowSize().width < 768;
}

/** Reactive top content inset in points: clears iOS Dynamic Island / Android status bar on mobile, or FloatingNav on desktop. */
export function pageTopInset(): number {
  if (isMobileLayout()) {
    return Math.max(16, safeArea().top + 12);
  }
  return 96;
}

/** Reactive bottom content inset in points: clears bottom TabBar / Material NavigationBar + home indicator on mobile. */
export function pageBottomInset(): number {
  if (isMobileLayout()) {
    return Math.max(84, safeArea().bottom + 76);
  }
  return 48;
}

/** Triggers subtle native selection haptic feedback on mobile platforms. */
export function hapticSelection(): void {
  if (!isMobile) return;
  try {
    Haptics.selection();
  } catch {
    // Safe no-op in headless tests or unsupported devices
  }
}

/** Triggers subtle native impact haptic feedback on mobile platforms. */
export function hapticImpact(style: "light" | "medium" | "heavy" | "soft" | "rigid" = "light"): void {
  if (!isMobile) return;
  try {
    Haptics.impact(style);
  } catch {
    // Safe no-op in headless tests or unsupported devices
  }
}
