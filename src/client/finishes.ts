import { CanvasTexture, Color, MeshLambertMaterial, RepeatWrapping, SRGBColorSpace } from "three";
import type { Finish, Tint } from "../shared/types";

export const TINT: Record<Tint, string> = {
  white: "#f4f2ed", cream: "#e6dcc8", charcoal: "#44484a", orange: "#e8772e",
  ochre: "#d3ab5c", clay: "#c98268", rose: "#cf929b", lilac: "#a593c4", denim: "#6480ae",
  sky: "#8fb6cc", teal: "#55969a", fern: "#68997a", sage: "#a9bb97", putty: "#b1a99b",
};
const WOOD: Partial<Record<Finish, [string, string]>> = { oak: ["#c9a677", "#8d6a41"], walnut: ["#75513a", "#3c261a"], parquet: ["#bf9866", "#85603a"] };
export const isWood = (finish: Finish) => finish === "oak" || finish === "walnut";

/** Repeatable randomness, so a room looks the same every time it is opened. */
export function random(seed: string): () => number {
  let a = [...seed].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619), 2166136261);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const shade = (hex: string, by: number) => {
  const c = new Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  return `#${c.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + by))).getHexString()}`;
};

type Draw = (g: CanvasRenderingContext2D, px: number, rnd: () => number, colour: string) => void;

function planks(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rnd: () => number, [base, dark]: [string, string]) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = shade(base, (rnd() - 0.5) * 0.07);
  g.fillRect(x, y, w, h);
  g.strokeStyle = dark;
  for (let i = 0; i < h / 2.2; i++) {
    g.globalAlpha = 0.05 + rnd() * 0.12;
    g.lineWidth = 0.5 + rnd() * 1.3;
    const at = y + rnd() * h;
    const bend = (rnd() - 0.5) * 7;
    g.beginPath(); g.moveTo(x, at);
    g.bezierCurveTo(x + w * 0.3, at + bend, x + w * 0.7, at - bend, x + w, at);
    g.stroke();
  }
  g.globalAlpha = 0.4; g.lineWidth = 1.2; g.strokeRect(x, y, w, h);
  g.restore();
}

const boards = (wood: [string, string]): Draw => (g, px, rnd) => {
  g.fillStyle = wood[0]; g.fillRect(0, 0, px, px);
  g.strokeStyle = wood[1];
  for (let i = 0; i < 520; i++) {
    g.globalAlpha = 0.03 + rnd() * 0.1;
    g.lineWidth = 0.6 + rnd() * 2;
    const at = rnd() * px;
    const bend = (rnd() - 0.5) * 26;
    for (const dy of [-px, 0, px]) { g.beginPath(); g.moveTo(0, at + dy); g.bezierCurveTo(px * 0.35, at + bend + dy, px * 0.65, at - bend + dy, px, at + dy); g.stroke(); }
  }
  g.globalAlpha = 1;
};

const grid = (w: number, h: number, offset: number, gap: number, wobble: number): Draw => (g, px, rnd, colour) => {
  g.fillStyle = shade(colour, colour === TINT.charcoal ? 0.25 : -0.11); // Grout
  g.fillRect(0, 0, px, px);
  for (let row = 0, y = 0; y < px - 1; row++, y += h) {
    for (let x = row % 2 ? -offset : 0; x < px - 1; x += w) {
      const tone = (rnd() - 0.5) * wobble;
      // Drawn twice at the edge, so the pattern joins up when it repeats.
      for (const at of x < 0 ? [x, x + px] : [x]) {
        g.fillStyle = shade(colour, tone);
        g.fillRect(at + gap / 2, y + gap / 2, w - gap, h - gap);
        if (wobble > 0.05) {
          const glaze = g.createLinearGradient(at, y, at + w, y + h);
          glaze.addColorStop(0, "rgba(255,255,255,.26)"); glaze.addColorStop(0.5, "rgba(255,255,255,0)"); glaze.addColorStop(1, "rgba(0,0,0,.1)");
          g.fillStyle = glaze;
          g.fillRect(at + gap / 2, y + gap / 2, w - gap, h - gap);
        }
      }
    }
  }
};

const speckle = (g: CanvasRenderingContext2D, px: number, rnd: () => number, count: number, size: number, alpha: number) => {
  for (let i = 0; i < count; i++) {
    g.fillStyle = rnd() > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(40,30,20,${alpha})`;
    g.fillRect(rnd() * px, rnd() * px, 1 + rnd() * size, 1 + rnd() * size);
  }
};

const weave = (step: number, strength: number): Draw => (g, px, rnd, colour) => {
  g.fillStyle = colour; g.fillRect(0, 0, px, px);
  for (let y = 0; y < px; y += step) for (let x = 0; x < px; x += step) {
    const over = (x / step + y / step) % 2;
    g.fillStyle = `rgba(${over ? "255,255,255" : "60,45,30"},${strength * (0.4 + rnd() * 0.6)})`;
    g.fillRect(x, y, over ? step : step * 0.8, over ? step * 0.8 : step);
  }
};

/** Each pattern says how many centimetres one repeat covers, so tiles come out at their real size. */
const PATTERN: Record<Exclude<Finish, "plain">, { cm: number; draw: Draw }> = {
  plaster: { cm: 200, draw: (g, px, rnd, colour) => {
    g.fillStyle = colour; g.fillRect(0, 0, px, px);
    for (let i = 0; i < 90; i++) {
      const [x, y, r] = [rnd() * px, rnd() * px, 50 + rnd() * 130];
      for (const dx of [-px, 0, px]) for (const dy of [-px, 0, px]) {
        const cloud = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        const ink = i % 2 ? "255,255,255" : "110,95,75";
        cloud.addColorStop(0, `rgba(${ink},.028)`); cloud.addColorStop(1, `rgba(${ink},0)`);
        g.fillStyle = cloud; g.fillRect(0, 0, px, px);
      }
    }
  } },
  oak: { cm: 180, draw: (g, px, rnd) => { const h = px / 12; for (let i = 0; i < 12; i++) { const cut = Math.floor(rnd() * px * 0.8 + px * 0.1); planks(g, 0, i * h, cut, h, rnd, WOOD.oak!); planks(g, cut, i * h, px - cut, h, rnd, WOOD.oak!); } } },
  walnut: { cm: 180, draw: (g, px, rnd) => { const h = px / 12; for (let i = 0; i < 12; i++) planks(g, 0, i * h, px, h, rnd, WOOD.walnut!); } },
  parquet: { cm: 80, draw: (g, px, rnd) => {
    // Herringbone of 10 x 40 cm blocks: each row steps along by one block's width.
    const u = px / 8;
    for (let r = -8; r < 16; r++) for (let c = -2; c < 4; c++) {
      const seed = random(`${((r % 8) + 8) % 8}`);
      planks(g, (r + c * 8) * u, r * u, 4 * u, u, seed, WOOD.parquet!);
      g.save(); g.translate((r + c * 8 + 4) * u + u, r * u); g.rotate(Math.PI / 2);
      planks(g, -3 * u, 0, 4 * u, u, seed, WOOD.parquet!); g.restore();
    }
    void rnd;
  } },
  linen: { cm: 24, draw: weave(4, 0.13) },
  jute: { cm: 30, draw: (g, px, rnd) => {
    g.fillStyle = "#b9935f"; g.fillRect(0, 0, px, px);
    const h = px / 16;
    for (let y = 0; y < 16; y++) for (let x = 0; x < 32; x++) {
      g.save(); g.translate((x + 0.5) * (px / 32), (y + 0.5) * h); g.rotate(y % 2 ? 0.6 : -0.6);
      g.fillStyle = shade("#b9935f", (rnd() - 0.5) * 0.18); g.fillRect(-px / 50, -h / 3, px / 25, h / 1.6); g.restore();
    }
  } },
  metro: { cm: 80, draw: (g, px, rnd, colour) => grid(px / 4, px / 8, px / 8, px / 200, 0.035)(g, px, rnd, colour) },
  square: { cm: 60, draw: (g, px, rnd, colour) => grid(px / 4, px / 4, 0, px / 180, 0.02)(g, px, rnd, colour) },
  zellige: { cm: 80, draw: (g, px, rnd, colour) => grid(px / 8, px / 8, 0, px / 300, 0.15)(g, px, rnd, colour) },
  checker: { cm: 60, draw: (g, px, _rnd, colour) => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
      g.fillStyle = (x + y) % 2 ? colour === TINT.white ? TINT.charcoal : colour : "#efebe2";
      g.fillRect((x * px) / 2, (y * px) / 2, px / 2, px / 2);
      g.strokeStyle = "rgba(90,85,75,.35)"; g.lineWidth = 2; g.strokeRect((x * px) / 2, (y * px) / 2, px / 2, px / 2);
    }
  } },
  terrazzo: { cm: 90, draw: (g, px, rnd, colour) => {
    g.fillStyle = shade(colour, 0.02); g.fillRect(0, 0, px, px);
    const chips = ["#b98468", "#8d8a80", "#d9c7a0", "#5f6f6a", "#ffffff"];
    for (let i = 0; i < 620; i++) {
      const [x, y, r] = [rnd() * px, rnd() * px, 2 + rnd() * 8];
      const corners = Array.from({ length: 5 }, (_, k) => [Math.cos(k * 1.257) * r * (0.6 + rnd() * 0.5), Math.sin(k * 1.257) * r * (0.6 + rnd() * 0.5)] as const);
      g.fillStyle = chips[Math.floor(rnd() * chips.length)]!;
      for (const dx of [-px, 0, px]) for (const dy of [-px, 0, px]) {
        g.beginPath(); corners.forEach(([cx, cy], k) => (k ? g.lineTo(x + dx + cx, y + dy + cy) : g.moveTo(x + dx + cx, y + dy + cy))); g.fill();
      }
    }
  } },
};

const cache = new Map<string, CanvasTexture>();

/** Textures are kept for the life of the page. Geometry must carry UVs measured in centimetres. */
export function material(finish: Finish, tint: Tint, solid = false): MeshLambertMaterial {
  const colour = TINT[tint];
  if (finish === "plain") return new MeshLambertMaterial({ color: colour });
  // Furniture is cut from whole boards, so it has grain but no floorboard joints.
  const board = solid && isWood(finish);
  const { cm, draw } = board ? { cm: 120, draw: boards(WOOD[finish]!) } : PATTERN[finish];
  const name = `${finish}-${tint}-${board}`;
  let texture = cache.get(name);
  if (!texture) {
    const px = 1024;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = px;
    const g = canvas.getContext("2d")!;
    const rnd = random(name);
    draw(g, px, rnd, colour);
    if (finish === "linen" || finish === "plaster") speckle(g, px, rnd, 2600, 1.5, 0.035);
    texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.anisotropy = 8;
    texture.repeat.set(1 / cm, 1 / cm);
    cache.set(name, texture);
  }
  return new MeshLambertMaterial({ map: texture });
}
