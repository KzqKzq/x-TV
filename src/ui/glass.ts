import { colorScheme, platform, reduceMotion, type TextStyle, type ViewStyle } from "nsh";

export type GlassStrength = "regular" | "strong" | "clear";

/** Continuous Apple squircle corner curvature + tabular figures style helpers. */
export const continuousCorners: ViewStyle = { borderCurve: "continuous" };
export const tabularNumsStyle: TextStyle = { fontVariant: "tabular-nums" };

/**
 * Native adaptation of bilalgursen/liquid-glass's clear/frosted material (MIT).
 * See ext/libretv-native/assets/liquid-glass-LICENSE.txt for the upstream notice.
 * Layers, from the back: a saturated blur of what is behind, a faint tint, a diagonal
 * specular sheen, a rim brighter on the top-left than on the bottom-right, an inner glow,
 * and a soft contact shadow below. Reads the appearance each call so it follows theme switches.
 */
export function glassStyle(strength: GlassStrength = "regular", pill = false): ViewStyle {
  const dark = colorScheme() === "dark";
  const android = platform.os === "android";
  const tint =
    strength === "strong"
      ? dark ? (android ? 0.90 : 0.72) : (android ? 0.94 : 0.85)
      : strength === "clear"
        ? dark ? (android ? 0.42 : 0.16) : (android ? 0.52 : 0.20)
        : dark ? (android ? 0.68 : 0.32) : (android ? 0.78 : 0.40);
  const blur = strength === "strong" ? 6 : strength === "clear" ? 3 : 4;
  // Android HWUI allocates a separate RenderEffect blur FBO per blurred view; skip per-control backdropFilter on Android to prevent ANRs on long lists.
  const blurProp: ViewStyle = android ? {} : { backdropFilter: `blur(${blur}px) saturate(150%)` };

  if (dark) {
    return {
      backgroundColor: `rgba(40,40,40,${tint})`,
      ...blurProp,
      backgroundImage:
        "linear-gradient(135deg, rgba(255,255,255,0.12), rgba(255,255,255,0.015) 42%, rgba(255,255,255,0) 65%, rgba(255,255,255,0.06))",
      borderWidth: 1,
      borderCurve: "continuous",
      borderTopColor: "rgba(255,255,255,0.45)",
      borderLeftColor: "rgba(255,255,255,0.24)",
      borderRightColor: "rgba(255,255,255,0.12)",
      borderBottomColor: "rgba(255,255,255,0.22)",
      boxShadow: [
        "inset 0 1px 0 rgba(255,255,255,0.10)",
        "inset 0 -1px 0 rgba(255,255,255,0.04)",
        "0 8px 24px rgba(0,0,0,0.22)",
      ].join(", "),
      ...(pill ? { borderRadius: 9999 } : {}),
    };
  }

  return {
    backgroundColor: `rgba(255,255,255,${tint})`,
    ...blurProp,
    backgroundImage:
      "linear-gradient(135deg, rgba(255,255,255,0.48), rgba(255,255,255,0.08) 42%, rgba(255,255,255,0) 65%, rgba(255,255,255,0.22))",
    borderWidth: 1,
    borderCurve: "continuous",
    borderTopColor: "rgba(255,255,255,0.95)",
    borderLeftColor: "rgba(255,255,255,0.8)",
    borderRightColor: "rgba(255,255,255,0.35)",
    borderBottomColor: "rgba(0,0,0,0.08)",
    boxShadow: [
      "inset 0 1px 0 rgba(255,255,255,0.9)",
      "inset 0 -1px 0 rgba(0,0,0,0.04)",
      "0 3px 10px rgba(0,0,0,0.07)",
      "0 1px 2px rgba(0,0,0,0.04)",
    ].join(", "),
    ...(pill ? { borderRadius: 9999 } : {}),
  };
}

/** The raised lens that slides under the selected glass tab. */
export function glassLensStyle(): ViewStyle {
  const dark = colorScheme() === "dark";
  return dark
    ? {
        ...controlGlass("tinted"),
        backgroundColor: "rgba(255,255,255,0.12)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.4)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 3px 10px rgba(0,0,0,0.22)",
      }
    : {
        ...controlGlass(),
        backgroundColor: "rgba(255,255,255,0.75)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,1)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.05)",
      };
}

// Keep semantic fills below the reflection. Native parts and long lists can
// share this material without allocating a backdrop texture for each item.
export function controlGlass(tone: "clear" | "tinted" | "field" = "clear"): ViewStyle {
  const dark = colorScheme() === "dark";
  const tinted = tone === "tinted";
  const shine = dark || tinted ? 0.19 : 0.68;
  return {
    ...(tinted ? {} : {
      backgroundColor: dark
        ? tone === "field" ? "rgba(0,0,0,0.25)" : "rgba(255,255,255,0.06)"
        : tone === "field" ? "rgba(100,114,136,0.12)" : "rgba(255,255,255,0.38)",
    }),
    borderCurve: "continuous",
    backgroundImage: `linear-gradient(155deg, rgba(255,255,255,${shine}), rgba(255,255,255,0.01) 52%, rgba(255,255,255,0.09))`,
    boxShadow: dark || tinted
      ? "inset 0 1px 0 rgba(255,255,255,0.35), inset 0 -1px 0 rgba(255,255,255,0.12), 0 2px 5px rgba(0,0,0,0.16)"
      : "inset 0 1px 0 rgba(255,255,255,0.95), inset 0 -1px 0 rgba(30,40,60,0.09), 0 2px 5px rgba(30,40,60,0.08)",
  };
}

export const glassHover: ViewStyle = {
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.65), inset 0 -1px 0 rgba(140,150,165,0.24), 0 3px 9px rgba(0,0,0,0.15)",
};
export const glassPressed: ViewStyle = {
  ...(reduceMotion() ? {} : { scale: 0.97 }),
  boxShadow: "inset 0 2px 4px rgba(0,0,0,0.18), inset 0 -1px 0 rgba(255,255,255,0.42)",
};
export function cardPressedStyle(scale = 0.985): ViewStyle {
  return reduceMotion() ? { opacity: 0.92 } : { scale };
}
export const glassRail: ViewStyle = {
  boxShadow: "inset 0 1px 2px rgba(0,0,0,0.22), inset 0 -1px 0 rgba(255,255,255,0.24)",
};
