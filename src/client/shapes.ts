import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, EdgesGeometry, Group, InstancedMesh, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshLambertMaterial,
  SphereGeometry, TorusGeometry, Vector3, type Material,
} from "three";
import type { Block } from "../shared/types";
import { isWood, material, random, TINT } from "./finishes";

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
function pillow(width: number, height: number, depth: number, round = 0.3): BufferGeometry {
  const geometry = new SphereGeometry(1, 72, 36);
  const at = geometry.attributes.position!;
  const uv = geometry.attributes.uv!;
  const soft = (n: number, power: number) => (Math.abs(n) < 1e-6 ? 0 : Math.sign(n) * Math.abs(n) ** power);
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const ring = Math.hypot(x, z) || 1;
    const out = ring ** 0.34;
    const px = soft(x / ring, round) * out * (width / 2);
    const pz = soft(z / ring, round) * out * (depth / 2);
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
    if (width <= 0 || height <= 0 || depth <= 0) return null;
    const mesh = new Mesh(slab(width, height, depth, isWood(b.finish), isWood(b.finish) ? group.children.length * 37 : 0), look);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry), line));
    group.add(mesh);
    return mesh;
  };
  /** Doors and windows vanish with their wall when it is seen from behind. */
  const onWall = (mesh: Mesh | null) => { if (mesh) mesh.userData.onWall = true; };
  const soft = (width: number, height: number, depth: number, x: number, y: number, z: number, tilt = 0) => {
    const mesh = new Mesh(pillow(width, height, depth, 0.1), skin);
    mesh.position.set(x, y, z);
    mesh.rotation.x = tilt;
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };

  if (b.shape === "cushion") {
    const mesh = new Mesh(pillow(w, h, d), skin);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  } else if (b.shape === "sofabed") {
    const thick = 12;
    if (b.stage === "bed") soft(w, h, d, 0, 0, 0);
    else {
      const pine = material("oak", "white", true);
      const wide = w * 0.75;
      const rail = new Mesh(new CylinderGeometry(2.2, 2.2, w, 20), pine);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, h / 2 - 2.2, -d / 2 + 9);
      rail.castShadow = true;
      group.add(rail);
      for (const side of [-1, 1]) {
        const peg = new Mesh(new CylinderGeometry(4, 4, 11, 24), pine);
        peg.rotation.x = Math.PI / 2;
        peg.position.set(side * (w / 2 - 12), h / 2 - 6, -d / 2 + 5.5);
        peg.castShadow = true;
        group.add(peg);
      }
      if (b.stage === "wall") soft(wide, thick, h - 4, 0, -2, -d / 2 + 8, Math.PI / 2);
      else {
        // Folded double to sit on, with the rest leaning up to the rail.
        const seat = Math.min(26, h * 0.4);
        for (const layer of [0, 1]) soft(wide, seat / 2 + 1, d - 4, 0, -h / 2 + seat * (0.25 + layer * 0.5), 2);
        const rise = h - seat * 0.7;
        const lean = 14;
        soft(wide, thick, Math.hypot(rise, lean), 0, h / 2 - rise / 2 - 1, -d / 2 + 8 + lean / 2, Math.PI / 2 - Math.atan2(lean, rise));
      }
    }
  } else if (b.shape === "door") {
    const frame = 5;
    const face = -d / 2;
    onWall(add(w - frame * 2, h - frame, 2, 0, -frame / 2, face + 1));
    onWall(add(frame, h, d, -w / 2 + frame / 2, 0, 0));
    onWall(add(frame, h, d, w / 2 - frame / 2, 0, 0));
    onWall(add(w - frame * 2, frame, d, 0, h / 2 - frame / 2, 0));
    const hinge = b.flip ? 1 : -1;
    onWall(add(10, 2, 3, -hinge * (w / 2 - frame - 9), -h / 2 + 100, face + 3.5, new MeshLambertMaterial({ color: "#55585a" })));
    // The floor it sweeps, so nothing gets planned there.
    const steps = 32;
    const arc = Array.from({ length: steps + 1 }, (_, i) => {
      const a = (i / steps) * (Math.PI / 2);
      return new Vector3(hinge * (w / 2 - Math.cos(a) * w), -h / 2 + 0.6, face + Math.sin(a) * w);
    });
    const sweep = new BufferGeometry().setFromPoints([...arc.slice(1).flatMap((p, i) => [arc[i]!, p]), arc[steps]!, new Vector3((hinge * w) / 2, -h / 2 + 0.6, face)]);
    group.add(new LineSegments(sweep, new LineBasicMaterial({ color: "#3a2f26", transparent: true, opacity: 0.6 })));
  } else if (b.shape === "window") {
    const frame = 5;
    const face = -d / 2;
    const glass = new MeshLambertMaterial({ color: "#c4dbe6", emissive: "#8fb0c0", emissiveIntensity: 0.25 });
    onWall(add(w - frame * 2, h - frame * 2, 1, 0, 0, face + 0.6, glass));
    for (const side of [-1, 1]) {
      onWall(add(frame, h, 4, side * (w / 2 - frame / 2), 0, face + 2));
      onWall(add(w - frame * 2, frame, 4, 0, side * (h / 2 - frame / 2), face + 2));
    }
    onWall(add(frame, h - frame * 2, 4, 0, 0, face + 2));
    onWall(add(w, 3, d, 0, -h / 2 + 1.5, 0)); // Its depth is how far the sill comes in.
  } else if (b.shape === "bike") {
    // Seen from the side: its length is the width, and the handlebars set the depth.
    const dark = new MeshLambertMaterial({ color: "#2b2d2f" });
    const at = (x: number, y: number, z = 0) => new Vector3((x * w) / 178, (y * h) / 105 - h / 2, z);
    const tube = (from: Vector3, to: Vector3, radius: number, look: Material = skin) => {
      const mesh = new Mesh(new CylinderGeometry(radius, radius, from.distanceTo(to), 14), look);
      mesh.position.copy(from).lerp(to, 0.5);
      mesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), to.clone().sub(from).normalize());
      mesh.castShadow = true;
      group.add(mesh);
    };
    const [rear, front, crank, seat, head] = [at(-55, 34), at(55, 34), at(-10, 29), at(-25, 82), at(37, 82)];
    for (const hub of [rear, front]) {
      const wheel = new Mesh(new TorusGeometry(32, 2, 12, 56), dark);
      wheel.scale.set(w / 178, h / 105, 1);
      wheel.position.copy(hub);
      wheel.castShadow = true;
      group.add(wheel);
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 8;
        const spoke = new Vector3((Math.cos(a) * 31 * w) / 178, (Math.sin(a) * 31 * h) / 105, 0);
        tube(hub.clone().sub(spoke), hub.clone().add(spoke), 0.2, dark);
      }
    }
    for (const [from, to] of [[crank, seat], [crank, head], [seat, head], [rear, crank], [rear, seat], [front, head]] as const) tube(from, to, 1.7);
    tube(seat, at(-28, 94), 1.3, dark);
    add((26 * w) / 178, 4, Math.min(14, d), (-29 * w) / 178, (96 * h) / 105 - h / 2, 0, dark);
    tube(head, at(35, 102), 1.4, dark);
    tube(at(37, 103, -d / 2), at(37, 103, d / 2), 1.4, dark);
    tube(at(-10, 29, -Math.min(18, d / 2)), at(-10, 29, Math.min(18, d / 2)), 1.6, dark);
  } else if (b.shape === "pegboard") {
    add(w, h, d, 0, 0, 0);
    const step = 5;
    const [across, down] = [Math.floor((w - 4) / step), Math.floor((h - 4) / step)];
    const holes = new InstancedMesh(new CylinderGeometry(0.5, 0.5, 0.2, 8).rotateX(Math.PI / 2), new MeshLambertMaterial({ color: "#3a3a36" }), across * down);
    for (let i = 0; i < across * down; i++) holes.setMatrixAt(i, new Matrix4().setPosition(((i % across) - (across - 1) / 2) * step, (Math.floor(i / across) - (down - 1) / 2) * step, d / 2 + 0.05));
    group.add(holes);
  } else if (b.shape === "roll") {
    const mat = new Mesh(new CylinderGeometry(0.5, 0.5, 1, 32), skin);
    mat.rotation.z = Math.PI / 2;
    mat.scale.set(h, w, d);
    mat.castShadow = mat.receiveShadow = true;
    group.add(mat);
  } else if (b.shape === "ring") {
    const tube = Math.min(d, w / 2, h / 2) / 2;
    const glow = new Mesh(new TorusGeometry(1, tube / (w / 2 - tube), 24, 72), new MeshLambertMaterial({ color: TINT[b.paint], emissive: TINT[b.paint], emissiveIntensity: 0.45 }));
    glow.scale.set(w / 2 - tube, h / 2 - tube, w / 2 - tube);
    group.add(glow);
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
