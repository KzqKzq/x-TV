import { signal } from "nsh";

// The empty search canvas and lenses share this window-space picture. This
// remains sampleable even when Windows renders a control into an isolated layer.
export const searchSceneVisible = signal(false);
export const sceneWgsl = `
fn scene(uv: vec2f) -> vec3f {
  let wave = uv.x + 0.24 * uv.y + 0.035 * sin(6.0 * uv.y);
  let ribbon = fract(wave * 2.6 + 0.13);
  let field = mix(vec3f(0.83,0.90,0.94), vec3f(0.89,0.86,0.94), smoothstep(0.15,0.9,uv.x));
  var col = mix(field, vec3f(0.48,0.64,0.79), smoothstep(0.45,0.74,ribbon) * (1.0-smoothstep(0.74,0.77,ribbon)) * 0.70);
  col = mix(col, vec3f(0.99), smoothstep(0.72,0.77,ribbon)*(1.0-smoothstep(0.77,0.96,ribbon))*0.82);
  return mix(col, vec3f(0.96), smoothstep(0.4,1.2,uv.y)*0.76);
}
`;
