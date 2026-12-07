// The grain grounds behind the screenshots: the kit's grain-gradient shader
// (src/scripts/fx), in Nyzuri's blues. Each .ground names the light it stands in
// (data-ground); with reduced motion the grain and the shapes hold still. Without
// WebGL the effect falls back to a CSS gradient, and without JavaScript the
// stylesheet's own gradient stays.

import { mount, register } from "./fx/fx.js";
import grain from "./fx/grain-gradient.js";

register(grain);

const INK = "#1c1c1e";
const PALETTES: Record<string, Record<string, string>> = {
  morning: { bg: "#c4d6f8", surface: "#93b2ec", ink: INK, accent: "#4f7fd9" },
  day: { bg: "#c4d6f8", surface: "#93b2ec", ink: INK, accent: "#7ba0e5" },
  dusk: { bg: "#93b2ec", surface: "#7ba0e5", ink: INK, accent: "#3f66ae" },
};

export function paintGrounds(still: boolean) {
  document.querySelectorAll<HTMLElement>(".ground[data-ground]").forEach((el, i) => {
    const palette = PALETTES[el.dataset.ground ?? ""];
    if (!palette) throw new Error(`no palette for ground "${el.dataset.ground}"`);
    const params = { speed: still ? 0 : 0.35, grainMotion: still ? 0 : 1, calmX: 0.2, calmY: 0.85, softness: 0.55 };
    mount(el, grain, { palette, params, seed: 7 + i * 13 }).catch((err: unknown) => console.warn("ground:", err));
  });
}
