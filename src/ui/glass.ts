import { colorScheme, type ViewStyle } from "nsh";

export type GlassStrength = "regular" | "strong" | "clear";

/**
 * Native adaptation of bilalgursen/liquid-glass's clear/frosted material (MIT).
 * See ext/libretv-native/assets/liquid-glass-LICENSE.txt for the upstream notice.
 * Layers, from the back: a saturated blur of what is behind, a faint tint, a diagonal
 * specular sheen, a rim brighter on the top-left than on the bottom-right, an inner glow,
 * and a soft contact shadow below. Reads the appearance each call so it follows theme switches.
 */
export function glassStyle(strength: GlassStrength = "regular", pill = false): ViewStyle {
  const dark = colorScheme() === "dark";
  const tint =
    strength === "strong"
      ? dark ? 0.72 : 0.85
      : strength === "clear"
        ? dark ? 0.16 : 0.20
        : dark ? 0.32 : 0.40;
  const blur = strength === "strong" ? 6 : strength === "clear" ? 3 : 4;

  if (dark) {
    return {
      backgroundColor: `rgba(40,40,40,${tint})`,
      backdropFilter: `blur(${blur}px) saturate(150%)`,
      backgroundImage:
        "linear-gradient(135deg, rgba(255,255,255,0.12), rgba(255,255,255,0.015) 42%, rgba(255,255,255,0) 65%, rgba(255,255,255,0.06))",
      borderWidth: 1,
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
    backdropFilter: `blur(${blur}px) saturate(150%)`,
    backgroundImage:
      "linear-gradient(135deg, rgba(255,255,255,0.48), rgba(255,255,255,0.08) 42%, rgba(255,255,255,0) 65%, rgba(255,255,255,0.22))",
    borderWidth: 1,
    borderTopColor: "rgba(255,255,255,0.95)",
    borderLeftColor: "rgba(255,255,255,0.8)",
    borderRightColor: "rgba(255,255,255,0.35)",
    borderBottomColor: "rgba(0,0,0,0.08)",
    boxShadow: [
      "inset 0 1px 0 rgba(255,255,255,0.9)",
      "inset 0 -1px 0 rgba(0,0,0,0.04)",
      "0 16.5px 36px rgba(0,0,0,0.08)",
      "0 26.4px 55.9px rgba(0,0,0,0.08)",
    ].join(", "),
    ...(pill ? { borderRadius: 9999 } : {}),
  };
}

/** The raised lens that slides under the selected glass tab. */
export function glassLensStyle(): ViewStyle {
  const dark = colorScheme() === "dark";
  return dark
    ? {
        backgroundColor: "rgba(255,255,255,0.12)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.4)",
        boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 3px 10px rgba(0,0,0,0.22)",
      }
    : {
        backgroundColor: "rgba(255,255,255,0.75)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,1)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.05)",
      };
}
