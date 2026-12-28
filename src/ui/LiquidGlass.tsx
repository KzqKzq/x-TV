import { sceneWgsl, searchSceneVisible } from "./glassScene";
import { platform, signal, windowSize, effect, type ViewRef, Shader, View, colorScheme, reduceMotion, shadersAvailable } from "nsh";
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
  sceneActive: f32,
  left: f32,
  top: f32,
  viewportW: f32,
  viewportH: f32,
  tint: f32,
  blur: f32,
}

fn rrect(p: vec2f, hs: vec2f, r: f32) -> f32 {
  let q = abs(p) - hs + vec2f(r);
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

${sceneWgsl}
fn sampleSafe(uv: vec2f) -> vec3f {
  // Clamp strictly inside [0, 1] so out-of-bounds taps never return transparent black (0,0,0,0)
  let texel = sample_backdrop(uv);
  if (uniforms.sceneActive > 0.5) {
    let page = (vec2f(uniforms.left, uniforms.top) + uv * nsh.size) / vec2f(uniforms.viewportW, uniforms.viewportH);
    return mix(scene(page), texel.rgb, texel.a);
  }
  return texel.rgb;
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

  // Port of liquid-glass/engine.ts: radialBend for sheets, height and
  // magnified local coordinates for controls. All distances are in DIPs.
  let band = max(1.0, minHalf * 0.70);
  let into = clamp(depth / band, 0.0, 1.0);
  let h0 = pow(into, 1.0 / 1.4);
  let height = sqrt(max(0.0, 1.0 - (1.0-h0)*(1.0-h0)));
  let t = 1.0 - into;
  let radial = p / max(length(p), 0.001);
  let sheet = uniforms.radius < minHalf - 1.0;
  let direction = select(n, radial, sheet);
  let bend = direction * select(min(band * 2.5, 34.0), min(nsh.size.x * 0.065, 80.0), sheet) * pow(t, select(3.0, 12.0, sheet));
  let at = vec2f(0.5) + (uv - vec2f(0.5)) / (1.0 + select(0.095, 0.0, sheet) * height);
  let bo = vec2f(uniforms.blur) / size;
  let coord = at - bend / size;
  var col = blur9(coord, bo);
  let split = bend * 0.035 / size;
  col.r += sampleSafe(coord - split).r - sampleSafe(coord).r;
  col.b += sampleSafe(coord + split).b - sampleSafe(coord).b;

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
  let hairline = 1.0 - smoothstep(0.0, 1.35, depth);
  let rimSpec = hairline * (0.24 + 0.56 * max(facing, 0.0) + 0.20 * max(-facing, 0.0));
  let topGloss = (1.0 - uv.y) * (1.0 - uv.y) * 0.05;

  var outc = col;
  if (uniforms.dark > 0.5) {
    outc = outc + vec3f(rimSpec * 0.58 + topGloss);
  } else {
    // Bright crisp white glass edge, with only a hair-thin definition line so light glass pops on white
    let subtleEdge = hairline * 0.05 * max(-facing, 0.0);
    outc = outc + vec3f(rimSpec * 0.72 + topGloss) - vec3f(subtleEdge);
  }
  // Composite the center over the actual window. A nested Windows surface can
  // supply an empty backdrop texture; its black RGB must not become opaque.
  let captured = max(uniforms.sceneActive, sample_backdrop(uv).a);
  let base = select(vec3f(0.98, 0.99, 1.0), vec3f(0.12), uniforms.dark > 0.5);
  // Internal reflection along the rounded bevel remains visible on a flat backdrop.
  let rim = 1.0 - smoothstep(0.0, min(4.0, band), depth);
  let shoulder = sin(3.14159 * rim) * rim * (1.0 - captured);
  let reflection = facing * shoulder * select(0.19, 0.14, uniforms.dark > 0.5);
  let body = mix(base, outc, captured) + vec3f(reflection);
  let opacity = mix(mix(uniforms.tint * 0.55, 0.92, max(rim, hairline)), 1.0, captured);
  return vec4f(clamp(body + vec3f((1.0 - captured) * rimSpec * 0.3), vec3f(0.0), vec3f(1.0)), cover * opacity);
}
`;

const PRESET: Record<GlassStrength, { tint: number; blur: number }> = {
  regular: { tint: 0.28, blur: 1.5 },
  strong: { tint: 0.62, blur: 4 },
  clear: { tint: 0.15, blur: 1 },
};

/**
 * Fills its (relative) parent with the Liquid Glass material, behind the parent's other
 * children. Falls back to the CSS glass of `glassStyle` where GPU shaders are unavailable.
 */
export function LiquidGlassBackdrop(props: {
  pill?: boolean;
  radius?: number;
  strength?: GlassStrength;
  tinted?: boolean;
}) {
  let node: ViewRef | undefined;
  const origin = signal<{ x: number; y: number } | null>(null);
  const measure = async () => {
    if (!searchSceneVisible() || !node) return;
    const layout = await node.measure();
    if (layout) origin.set(layout.pagePosition);
  };
  effect(() => { windowSize(); measure(); });
  // Let the semantic button color show through the clear optical layer.
  const opacity = () => props.tinted ? 0.18 : 1;
  const preset = () => PRESET[props.strength ?? "regular"];
  const radius = () => (props.pill ? 9999 : (props.radius ?? 16));

  return (
    <If
      when={shadersAvailable() && !reduceMotion() && platform.os !== "android"}
      else={
        <View
          class="absolute inset-0"
          style={{ ...glassStyle(props.strength ?? "regular", props.pill), borderRadius: radius(), opacity: opacity(), pointerEvents: "none" }}
        />
      }
    >
      <Shader
        ref={el => { node = el; measure(); }} onLayout={measure}
        source={LIQUID_GLASS}
        class="absolute inset-0"
        uniforms={{
          dark: colorScheme() === "dark" ? 1 : 0,
          radius: radius(),
          sceneActive: searchSceneVisible() && origin() ? 1 : 0,
          left: origin()?.x ?? 0, top: origin()?.y ?? 0,
          viewportW: Math.max(1, windowSize().width), viewportH: Math.max(1, windowSize().height),
          tint: preset().tint,
          blur: preset().blur,
        }}
        style={{ borderRadius: radius(), opacity: opacity(), pointerEvents: "none" }}
      />
    </If>
  );
}
