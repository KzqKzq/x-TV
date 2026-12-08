import { colorScheme, type ViewStyle } from "nsh";

export type GlassStrength = "regular" | "strong" | "clear";

/**
 * Apple "Liquid Glass" material for floating surfaces (nav capsule, HUD, popups, toasts).
 * Layers, from the back: a saturated blur of what is behind, a faint tint, a diagonal
 * specular sheen, a rim brighter on the top-left than on the bottom-right, an inner glow,
 * and a soft contact shadow below. Reads the appearance each call so it follows theme switches.
 */
export function glassStyle(strength: GlassStrength = "regular", pill = false): ViewStyle {
  const dark = colorScheme() === "dark";
  const tint =
    strength === "strong"
      ? dark ? 0.16 : 0.5
      : strength === "clear"
        ? dark ? 0.05 : 0.14
        : dark ? 0.1 : 0.3;
  const blur = strength === "clear" ? 18 : 30;

  if (dark) {
    return {
      backgroundColor: `rgba(255,255,255,${tint})`,
      backdropFilter: `blur(${blur}px) saturate(170%) brightness(1.15)`,
      backgroundImage:
        "linear-gradient(135deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0.03) 38%, rgba(255,255,255,0.0) 62%, rgba(255,255,255,0.1) 100%)",
      borderWidth: 1,
      borderTopColor: "rgba(255,255,255,0.45)",
      borderLeftColor: "rgba(255,255,255,0.3)",
      borderRightColor: "rgba(255,255,255,0.1)",
      borderBottomColor: "rgba(255,255,255,0.08)",
      boxShadow: [
        "inset 0 1px 0.5px rgba(255,255,255,0.55)",
        "inset 0 -1px 1px rgba(255,255,255,0.08)",
        "inset 0 0 18px rgba(255,255,255,0.07)",
        "0 12px 36px rgba(0,0,0,0.55)",
        "0 2px 6px rgba(0,0,0,0.35)",
      ].join(", "),
      ...(pill ? { borderRadius: 9999 } : {}),
    };
  }

  return {
    backgroundColor: `rgba(255,255,255,${tint})`,
    backdropFilter: `blur(${blur}px) saturate(180%) brightness(1.06)`,
    backgroundImage:
      "linear-gradient(135deg, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.12) 40%, rgba(255,255,255,0.0) 62%, rgba(255,255,255,0.35) 100%)",
    borderWidth: 1,
    borderTopColor: "rgba(255,255,255,0.95)",
    borderLeftColor: "rgba(255,255,255,0.8)",
    borderRightColor: "rgba(255,255,255,0.35)",
    borderBottomColor: "rgba(0,0,0,0.08)",
    boxShadow: [
      "inset 0 1.5px 1px rgba(255,255,255,0.95)",
      "inset 0 -1.5px 2px rgba(0,0,0,0.07)",
      "inset 0 0 22px rgba(255,255,255,0.45)",
      "0 14px 38px rgba(0,0,0,0.16)",
      "0 2px 6px rgba(0,0,0,0.1)",
    ].join(", "),
    ...(pill ? { borderRadius: 9999 } : {}),
  };
}

/** The raised lens that slides under the selected glass tab. */
export function glassLensStyle(): ViewStyle {
  const dark = colorScheme() === "dark";
  return dark
    ? {
        backgroundColor: "rgba(255,255,255,0.18)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,0.22)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.28)",
      }
    : {
        backgroundColor: "rgba(255,255,255,0.92)",
        borderWidth: 1,
        borderColor: "rgba(255,255,255,1)",
        boxShadow: "0 2px 8px rgba(0,0,0,0.08), 0 1px 2px rgba(0,0,0,0.05)",
      };
}
