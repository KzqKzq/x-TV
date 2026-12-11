import { Shader, View, colorScheme, reduceMotion, shadersAvailable } from "nsh";
import { glassStyle, type GlassStrength } from "./glass";

/**
 * Clean, airy Apple Liquid Glass GPU shader:
 * - Scales the refractive bevel proportionally to element height (max ~6px on pills, ~10px on sheets)
 *   so small pills and circular icon buttons never collapse into dark pillow bevels.
 * - Uses a uniform luminous frosted base (no dark inner edge halo) so text stays crisp.
 * - Applies gentle optical refraction + subtle RGB dispersion strictly within the thin outer edge,
 *   finished with a razor-thin 1.2px directional specular glass hairline.
 */
const LIQUID_GLASS = /* wgsl */ `
struct Uniforms {
  dark: f32,
  radius: f32,
  maxBevel: f32,
  refractPx: f32,
  tint: f32,
  blur: f32,
}

fn rrect(p: vec2f, hs: vec2f, r: f32) -> f32 {
  let q = abs(p) - hs + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

fn sampleSafe(uv: vec2f) -> vec3f {
  // Clamp strictly inside [0, 1] so out-of-bounds taps never return transparent black (0,0,0,0)
  return sample_backdrop(clamp(uv, vec2f(0.004), vec2f(0.996))).rgb;
}

fn blur9(uv: vec2f, b: vec2f) -> vec3f {
  var c = sampleSafe(uv) * 0.24;
  c += sampleSafe(uv + vec2f(b.x, 0.0)) * 0.11;
  c += sampleSafe(uv + vec2f(-b.x, 0.0)) * 0.11;
  c += sampleSafe(uv + vec2f(0.0, b.y)) * 0.11;
  c += sampleSafe(uv + vec2f(0.0, -b.y)) * 0.11;
  c += sampleSafe(uv + vec2f(b.x, b.y)) * 0.08;
  c += sampleSafe(uv + vec2f(-b.x, b.y)) * 0.08;
  c += sampleSafe(uv + vec2f(b.x, -b.y)) * 0.08;
  c += sampleSafe(uv + vec2f(-b.x, -b.y)) * 0.08;
  return c;
}

fn shade(uv: vec2f) -> vec4f {
  let size = nsh.size;
  let hs = size * 0.5;
  let minHalf = min(hs.x, hs.y);
  let p = (uv - vec2f(0.5)) * size;
  let r = min(uniforms.radius, minHalf);
  let d = rrect(p, hs, r);
  let depth = -d;
  let cover = clamp(0.5 - d, 0.0, 1.0);

  let e = 0.75;
  let g = vec2f(
    rrect(p + vec2f(e, 0.0), hs, r) - rrect(p - vec2f(e, 0.0), hs, r),
    rrect(p + vec2f(0.0, e), hs, r) - rrect(p - vec2f(0.0, e), hs, r)
  );
  let n = g / max(length(g), 0.0001);

  // Keep refractive rim thin and proportional so pills stay flat and clean in the center
  let w = max(min(uniforms.maxBevel, minHalf * 0.32), 2.5);
  let t = clamp(1.0 - depth / w, 0.0, 1.0);
  // Reference material: bend concentrated in the bevel, with a still, readable center.
  let edge = pow(t, 4.0);

  // Subtle glass lens pull strictly along the outer edge, clamped inside backdrop bounds
  let pull = n * (edge * min(uniforms.refractPx, minHalf * 0.25));
  let uvR = clamp(uv - pull * 0.98 / size, vec2f(0.002), vec2f(0.998));
  let uvG = clamp(uv - pull / size, vec2f(0.002), vec2f(0.998));
  let uvB = clamp(uv - pull * 1.02 / size, vec2f(0.002), vec2f(0.998));

  let bo = vec2f(uniforms.blur) / size;
  var col = vec3f(blur9(uvR, bo).r, blur9(uvG, bo).g, blur9(uvB, bo).b);

  // Mild vibrancy boost like iOS/macOS glass vibrancy
  let lum = dot(col, vec3f(0.299, 0.587, 0.114));
  col = mix(vec3f(lum), col, 1.5);

  // Uniform airy glass body (no muddy dark rim halo)
  if (uniforms.dark > 0.5) {
    col = mix(col, vec3f(0.157, 0.157, 0.157), uniforms.tint);
  } else {
    col = mix(col, vec3f(0.99, 0.99, 1.0), uniforms.tint);
  }

  // Razor-thin specular hairline around the glass edge + gentle top gloss
  let light = normalize(vec2f(-0.45, -0.89));
  let facing = dot(n, light);
  let hairline = smoothstep(1.35, 0.0, depth);
  let rimSpec = hairline * (0.24 + 0.56 * max(facing, 0.0) + 0.20 * max(-facing, 0.0));
  let topGloss = (1.0 - uv.y) * (1.0 - uv.y) * 0.05;

  var outc = col;
  if (uniforms.dark > 0.5) {
    outc = outc + vec3f(rimSpec * 0.34 + topGloss);
  } else {
    // Bright crisp white glass edge, with only a hair-thin definition line so light glass pops on white
    let subtleEdge = hairline * 0.05 * max(-facing, 0.0);
    outc = outc + vec3f(rimSpec * 0.72 + topGloss) - vec3f(subtleEdge);
  }
  return vec4f(clamp(outc, vec3f(0.0), vec3f(1.0)), cover);
}
`;

const PRESET: Record<GlassStrength, { tint: number; blur: number; refractPx: number; maxBevel: number }> = {
  regular: { tint: 0.60, blur: 4, refractPx: 8, maxBevel: 7 },
  strong: { tint: 0.78, blur: 6, refractPx: 12, maxBevel: 10 },
  clear: { tint: 0.32, blur: 3, refractPx: 8, maxBevel: 6 },
};

/**
 * Fills its (relative) parent with the Liquid Glass material, behind the parent's other
 * children. Falls back to the CSS glass of `glassStyle` where GPU shaders are unavailable.
 */
export function LiquidGlassBackdrop(props: {
  pill?: boolean;
  radius?: number;
  strength?: GlassStrength;
}) {
  const preset = () => PRESET[props.strength ?? "regular"];
  const radius = () => (props.pill ? 9999 : (props.radius ?? 16));
  const shadow = () =>
    colorScheme() === "dark"
      ? "0 8px 24px rgba(0,0,0,0.42), 0 1px 2px rgba(0,0,0,0.28)"
      : "0 4px 18px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.06)";

  return (
    <If
      when={shadersAvailable() && !reduceMotion()}
      else={
        <View
          class="absolute inset-0"
          style={{ ...glassStyle(props.strength ?? "regular", props.pill), borderRadius: radius(), pointerEvents: "none" }}
        />
      }
    >
      <Shader
        source={LIQUID_GLASS}
        class="absolute inset-0"
        uniforms={{
          dark: colorScheme() === "dark" ? 1 : 0,
          radius: radius(),
          maxBevel: preset().maxBevel,
          refractPx: preset().refractPx,
          tint: preset().tint,
          blur: preset().blur,
        }}
        style={{ borderRadius: radius(), boxShadow: shadow(), pointerEvents: "none" }}
      />
    </If>
  );
}
