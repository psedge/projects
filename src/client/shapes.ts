import {
  BoxGeometry, Color, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshLambertMaterial,
  SphereGeometry, type BufferGeometry, type Material,
} from "three";
import type { Block } from "../shared/types";
import { isWood, material, random } from "./finishes";

const BOARD = 2.2;
const BOOKS = ["#8c4a3b", "#39534f", "#c9a25d", "#4c5874", "#e5dccb", "#a9764f", "#71806a", "#d8cfc0", "#2f3437", "#b9a58c", "#efe9dd", "#7d8c96"];

/** A box whose UVs are in centimetres, with any grain running along the longer side of each face. */
export function slab(width: number, height: number, depth: number, grain = false, shift = 0): BoxGeometry {
  const geometry = new BoxGeometry(width, height, depth);
  const uv = geometry.attributes.uv!;
  const faces = [[depth, height], [depth, height], [width, depth], [width, depth], [width, height], [width, height]] as const;
  faces.forEach(([across, along], face) => {
    for (let i = face * 4; i < face * 4 + 4; i++) {
      const u = uv.getX(i) * across;
      const v = uv.getY(i) * along;
      if (grain && along > across) uv.setXY(i, v, u + shift); else uv.setXY(i, u, v + shift);
    }
  });
  return geometry;
}

/** A plump rectangle: flat enough to sit on, soft at every edge. */
function pillow(width: number, height: number, depth: number): BufferGeometry {
  const geometry = new SphereGeometry(1, 72, 36);
  const at = geometry.attributes.position!;
  const uv = geometry.attributes.uv!;
  const soft = (n: number, power: number) => Math.sign(n) * Math.abs(n) ** power;
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const ring = Math.hypot(x, z) || 1;
    const out = ring ** 0.34;
    const px = soft(x / ring, 0.3) * out * (width / 2);
    const pz = soft(z / ring, 0.3) * out * (depth / 2);
    at.setXYZ(i, px, soft(y, 0.62) * (height / 2), pz);
    uv.setXY(i, px, pz + y * height);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Builds a block around its own centre. Its front faces +z before it is turned. */
export function build(b: Block): Group {
  const group = new Group();
  const sideways = b.turn % 180 !== 0;
  const w = sideways ? b.depth : b.width;
  const d = sideways ? b.width : b.depth;
  const h = b.height;
  group.rotation.y = (b.turn * Math.PI) / 180;
  const skin = material(b.finish, b.paint, true);
  const line = new LineBasicMaterial({ color: "#3a2f26", transparent: true, opacity: 0.22 });

  const add = (width: number, height: number, depth: number, x: number, y: number, z: number, look: Material = skin) => {
    if (width <= 0 || height <= 0 || depth <= 0) return;
    const mesh = new Mesh(slab(width, height, depth, isWood(b.finish), isWood(b.finish) ? group.children.length * 37 : 0), look);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry), line));
    group.add(mesh);
  };

  if (b.shape === "cushion") {
    const mesh = new Mesh(pillow(w, h, d), skin);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  } else if (b.shape === "drawers") {
    const count = Math.max(1, b.parts);
    const front = 2;
    const each = w / count;
    const margin = Math.min(b.margin, each * 0.4);
    const rim = Math.min(b.margin, h * 0.16);
    const width = each - margin * 2;
    const height = h - rim * 2;
    const open = Math.min(b.open, d - front);
    const dark = new MeshLambertMaterial({ color: "#1d1712" });
    add(w, h, d - front, 0, 0, -front / 2);
    for (let i = 0; i < count; i++) {
      const x = -w / 2 + each * (i + 0.5);
      const face = d / 2 - front;
      add(width + 0.8, height + 0.8, 0.3, x, 0, face + 0.1, dark);
      add(width, height, front, x, 0, face + front / 2 + open);
      add(Math.min(26, width * 0.4), 2.4, 0.4, x, height / 2 - 5, face + front + open + 0.05, dark);
      if (open > 1) {
        const side = height * 0.78;
        const y = -height / 2 + side / 2;
        add(1.5, side, open, x - width / 2 + 2, y, face + open / 2);
        add(1.5, side, open, x + width / 2 - 2, y, face + open / 2);
        add(width - 5, 1.2, open, x, -height / 2 + 2, face + open / 2);
      }
    }
  } else if (b.shape === "shelves") {
    const rows = Math.max(1, b.parts);
    const bays = Math.max(1, Math.ceil(w / 90));
    add(w, h, 1, 0, 0, -d / 2 + 0.5);
    for (let i = 0; i <= bays; i++) add(BOARD, h, d - 1, -w / 2 + BOARD / 2 + ((w - BOARD) / bays) * i, 0, 0.5);
    for (let i = 0; i <= rows; i++) add(w - BOARD * 2, BOARD, d - 1.4, 0, -h / 2 + BOARD / 2 + ((h - BOARD) / rows) * i, 0.3);
    if (b.filled) group.add(books(b, w, h, d, rows, bays));
  } else {
    add(w, h, d, 0, 0, 0);
  }
  return group;
}

function books(b: Block, w: number, h: number, d: number, rows: number, bays: number): InstancedMesh {
  const rnd = random(b.id);
  const all: { at: Matrix4; colour: Color }[] = [];
  const bay = (w - BOARD) / bays;
  const gap = (h - BOARD) / rows - BOARD;
  for (let row = 0; row < rows; row++) for (let column = 0; column < bays; column++) {
    const left = -w / 2 + BOARD + bay * column + 1;
    const right = left + bay - BOARD - 2;
    const floor = -h / 2 + BOARD + ((h - BOARD) / rows) * row;
    let x = left + (rnd() < 0.35 ? rnd() * bay * 0.3 : 0);
    const stop = right - (rnd() < 0.5 ? rnd() * bay * 0.4 : 0);
    while (x < stop) {
      const thick = 1.8 + rnd() * 3;
      if (x + thick > stop) break;
      const tall = Math.min(gap * 0.94, Math.max(8, Math.min(30, gap) * (0.62 + rnd() * 0.3)));
      const deep = Math.min(d - 5, 15 + rnd() * 5);
      const at = new Matrix4().makeScale(thick - 0.15, tall, deep).setPosition(x + thick / 2, floor + tall / 2, d / 2 - 2.5 - deep / 2);
      all.push({ at, colour: new Color(BOOKS[Math.floor(rnd() * BOOKS.length)]!) });
      x += thick;
    }
  }
  const mesh = new InstancedMesh(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), all.length);
  all.forEach((book, i) => { mesh.setMatrixAt(i, book.at); mesh.setColorAt(i, book.colour); });
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
