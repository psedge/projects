import {
  AmbientLight, BoxGeometry, BufferGeometry, Color, DirectionalLight, EdgesGeometry, Float32BufferAttribute, Group, LineBasicMaterial,
  LineSegments, Mesh, MeshLambertMaterial, PCFShadowMap, PerspectiveCamera, Plane, PlaneGeometry, Raycaster, Scene, ShadowMaterial,
  Vector2, Vector3, WebGLRenderer,
} from "three";
import type { Block, Paint, Space } from "../shared/types";

const PAINT: Record<Paint, string> = {
  ochre: "#d3ab5c", clay: "#c98268", rose: "#cf929b", lilac: "#a593c4", denim: "#6480ae",
  sky: "#8fb6cc", teal: "#55969a", fern: "#68997a", sage: "#a9bb97", putty: "#b1a99b",
};
const SNAP = 6;
const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(Math.max(low, high), n));

interface Label { at: Vector3; text: string; strong?: boolean }

/**
 * A plain architect's model of the room: 1 unit is 1 cm, with the origin at the
 * back left corner. It draws only when something changes. Labels are HTML laid
 * over the canvas, so they stay crisp and use the page's own type.
 */
export class Room3D {
  onSelect: (id: string | null) => void = () => {};
  onMove: (id: string, left: number, back: number) => void = () => {};

  private renderer: WebGLRenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(28, 1, 10, 60000);
  private model = new Group();
  private sun = new DirectionalLight(0xffffff, 2.1);
  private meshes = new Map<string, Mesh>();
  private labels: Label[] = [];
  private space: Space | null = null;
  private selected: string | null = null;
  private turn = { now: 0.62, to: 0.62 };
  private pitch = { now: 0.5, to: 0.5 };
  private zoom = { now: 1, to: 1 };
  private frame = 0;
  private watch: ResizeObserver;
  private theme: MutationObserver;
  private cleanup: () => void;

  constructor(private canvas: HTMLCanvasElement, private overlay: HTMLElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.radius = 6;
    this.scene.add(new AmbientLight(0xffffff, 1.7), this.sun, this.sun.target, this.model);
    this.watch = new ResizeObserver(() => this.draw());
    this.watch.observe(canvas.parentElement!);
    this.theme = new MutationObserver(() => this.space && this.set(this.space, this.selected));
    this.theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    this.cleanup = this.listen();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
    this.theme.disconnect();
    this.cleanup();
    this.clear();
    this.renderer.dispose();
  }

  turnBy(radians: number) { this.turn.to += radians; this.draw(); }
  zoomBy(factor: number) { this.zoom.to = clamp(this.zoom.to * factor, 0.5, 3); this.draw(); }

  set(space: Space, selected: string | null) {
    this.space = space;
    this.selected = selected;
    this.clear();
    const { width: w, depth: d, height: h } = space;
    const css = getComputedStyle(document.documentElement);
    const ink = new Color(css.getPropertyValue("--ink").trim());
    const line = new Color(css.getPropertyValue("--ink-2").trim());
    const wall = new Color(css.getPropertyValue("--well").trim());

    // Each wall faces inwards and hides when seen from behind, so the near ones open up.
    const face = (width: number, height: number, place: (m: Mesh) => void, shade = 1) => {
      const mesh = new Mesh(new PlaneGeometry(width, height), new MeshLambertMaterial({ color: wall.clone().multiplyScalar(shade), emissive: wall, emissiveIntensity: 0.18 }));
      place(mesh);
      this.model.add(mesh);
      const edge = new LineSegments(new EdgesGeometry(mesh.geometry), new LineBasicMaterial({ color: line, transparent: true, opacity: 0.55 }));
      edge.userData.wall = mesh;
      edge.position.copy(mesh.position);
      edge.rotation.copy(mesh.rotation);
      this.model.add(edge);
    };
    face(w, h, (m) => m.position.set(w / 2, h / 2, 0));
    face(w, h, (m) => { m.position.set(w / 2, h / 2, d); m.rotation.y = Math.PI; });
    face(d, h, (m) => { m.position.set(0, h / 2, d / 2); m.rotation.y = Math.PI / 2; }, 0.96);
    face(d, h, (m) => { m.position.set(w, h / 2, d / 2); m.rotation.y = -Math.PI / 2; }, 0.96);
    face(w, d, (m) => { m.position.set(w / 2, 0, d / 2); m.rotation.x = -Math.PI / 2; }, 0.98);
    const shadow = new Mesh(new PlaneGeometry(w, d), new ShadowMaterial({ opacity: 0.17 }));
    shadow.position.set(w / 2, 0.3, d / 2);
    shadow.rotation.x = -Math.PI / 2;
    shadow.receiveShadow = true;
    this.model.add(shadow);

    for (const b of space.blocks) {
      const mesh = new Mesh(new BoxGeometry(b.width, b.height, b.depth), new MeshLambertMaterial({ color: PAINT[b.paint] }));
      mesh.castShadow = true;
      mesh.userData.id = b.id;
      mesh.add(new LineSegments(new EdgesGeometry(mesh.geometry), new LineBasicMaterial({ color: ink, transparent: true, opacity: b.id === selected ? 1 : 0.35 })));
      this.meshes.set(b.id, mesh);
      this.model.add(mesh);
      this.place(b);
    }

    const reach = Math.max(w, d, h);
    this.sun.position.set(w * 0.5 - reach * 0.75, h + reach * 1.1, d * 0.5 + reach * 0.55);
    this.sun.target.position.set(w / 2, 0, d / 2);
    Object.assign(this.sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: reach * 5 });
    this.sun.shadow.camera.updateProjectionMatrix();
    this.measure();
    this.draw();
  }

  private place(b: Block) {
    this.meshes.get(b.id)?.position.set(b.left + b.width / 2, b.up + b.height / 2, b.back + b.depth / 2);
  }

  /** Works out the labels, and the gap lines from the selected thing to each wall. */
  private measure() {
    const space = this.space!;
    const { width: w, depth: d, height: h } = space;
    for (const old of this.model.children.filter((c) => c.userData.gaps)) this.discard(old);
    const cm = (n: number) => `${Math.round(n * 10) / 10}`;
    this.labels = [];
    const b = space.blocks.find((x) => x.id === this.selected);
    for (const x of space.blocks) {
      if (x !== b && x.name) this.labels.push({ at: new Vector3(x.left + x.width / 2, x.up + x.height, x.back + x.depth / 2), text: x.name });
    }
    if (!b) return;
    const midX = b.left + b.width / 2;
    const midZ = b.back + b.depth / 2;
    this.labels.push({ at: new Vector3(midX, b.up + b.height, midZ), text: `${b.name ? `${b.name} ` : ""}${cm(b.width)} × ${cm(b.depth)} × ${cm(b.height)}`, strong: true });
    const points: number[] = [];
    const gap = (size: number, x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
      if (size < 1) return;
      points.push(x1, y1, z1, x2, y2, z2);
      this.labels.push({ at: new Vector3((x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2), text: cm(size) });
    };
    const y = Math.max(b.up, 1);
    gap(b.left, 0, y, midZ, b.left, y, midZ);
    gap(w - b.left - b.width, b.left + b.width, y, midZ, w, y, midZ);
    gap(b.back, midX, y, 0, midX, y, b.back);
    gap(d - b.back - b.depth, midX, y, b.back + b.depth, midX, y, d);
    gap(h - b.up - b.height, midX, b.up + b.height, b.back, midX, h, b.back);
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
    const lines = new LineSegments(geometry, new LineBasicMaterial({ color: new Color(getComputedStyle(document.documentElement).getPropertyValue("--danger").trim()) }));
    lines.userData.gaps = true;
    this.model.add(lines);
  }

  private discard(object: import("three").Object3D) {
    object.traverse((o) => {
      if (o instanceof Mesh || o instanceof LineSegments) { o.geometry.dispose(); (o.material as LineBasicMaterial).dispose(); }
    });
    object.removeFromParent();
  }

  private clear() {
    for (const child of [...this.model.children]) this.discard(child);
    this.meshes.clear();
  }

  private draw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  private render() {
    if (!this.space) return;
    const box = this.canvas.parentElement!.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const { width: w, depth: d, height: h } = this.space;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let moving = false;
    for (const v of [this.turn, this.pitch, this.zoom]) {
      v.now += (v.to - v.now) * (still ? 1 : 0.16);
      if (Math.abs(v.to - v.now) > 0.0005) moving = true; else v.now = v.to;
    }

    this.renderer.setSize(box.width, box.height, false);
    this.camera.aspect = box.width / box.height;
    const radius = Math.hypot(w, d, h) / 2;
    const half = (this.camera.fov / 2) * (Math.PI / 180);
    const distance = (radius / Math.sin(Math.atan(Math.tan(half) * Math.min(1, this.camera.aspect)))) * 0.92 / this.zoom.now;
    const centre = new Vector3(w / 2, h * 0.38, d / 2);
    this.camera.position.set(
      centre.x + Math.sin(this.turn.now) * Math.cos(this.pitch.now) * distance,
      centre.y + Math.sin(this.pitch.now) * distance,
      centre.z + Math.cos(this.turn.now) * Math.cos(this.pitch.now) * distance,
    );
    this.camera.lookAt(centre);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    for (const o of this.model.children) {
      const wall = o.userData.wall as Mesh | undefined;
      if (wall) o.visible = new Vector3(0, 0, 1).applyQuaternion(wall.quaternion).dot(this.camera.position.clone().sub(wall.position)) > 0;
    }
    this.renderer.render(this.scene, this.camera);
    this.write(box.width, box.height);
    if (moving) this.draw();
  }

  private write(width: number, height: number) {
    const { width: w, depth: d, height: h } = this.space!;
    const front = this.camera.position.z > d / 2;
    const right = this.camera.position.x > w / 2;
    // Room sizes sit on the nearest floor edges and the far upright.
    const all: Label[] = [
      { at: new Vector3(w / 2, 0, front ? d : 0), text: `${w}` },
      { at: new Vector3(right ? w : 0, 0, d / 2), text: `${d}` },
      { at: new Vector3(right ? 0 : w, h / 2, front ? d : 0), text: `${h}` },
      ...this.labels,
    ];
    while (this.overlay.children.length > all.length) this.overlay.lastChild!.remove();
    while (this.overlay.children.length < all.length) this.overlay.append(document.createElement("span"));
    all.forEach((label, i) => {
      const el = this.overlay.children[i] as HTMLElement;
      const p = label.at.clone().project(this.camera);
      if (el.textContent !== label.text) el.textContent = label.text;
      el.className = i < 3 ? "room-size" : label.strong ? "strong" : "";
      const drop = i < 2 ? 14 : label.strong || i >= 3 ? -11 : 0;
      el.style.transform = `translate(-50%, -50%) translate(${((p.x + 1) / 2) * width}px, ${((1 - p.y) / 2) * height + drop}px)`;
    });
  }

  private listen() {
    const canvas = this.canvas;
    const ray = new Raycaster();
    const pointers = new Map<number, { x: number; y: number }>();
    let mode: { id: string; plane: Plane; dx: number; dz: number } | "turn" | null = null;
    let moved = 0;
    let spread = 0;

    const aim = (e: PointerEvent) => {
      const box = canvas.getBoundingClientRect();
      ray.setFromCamera(new Vector2(((e.clientX - box.left) / box.width) * 2 - 1, 1 - ((e.clientY - box.top) / box.height) * 2), this.camera);
    };
    const gap = () => { const [a, b] = [...pointers.values()]; return Math.hypot(a!.x - b!.x, a!.y - b!.y); };

    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) { mode = null; spread = gap(); moved = 99; return; }
      moved = 0;
      aim(e);
      const hit = ray.intersectObjects([...this.meshes.values()], false)[0];
      const block = hit && this.space!.blocks.find((b) => b.id === hit.object.userData.id);
      if (!block) { mode = "turn"; return; }
      // Slide along the level where it was grabbed, so it stays under the finger.
      mode = { id: block.id, plane: new Plane(new Vector3(0, 1, 0), -hit.point.y), dx: hit.point.x - block.left, dz: hit.point.z - block.back };
      if (this.selected !== block.id) this.onSelect(block.id);
    };
    const move = (e: PointerEvent) => {
      const last = pointers.get(e.pointerId);
      if (!last) { canvas.style.cursor = ""; return; }
      const dx = e.clientX - last.x;
      const dy = e.clientY - last.y;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved += Math.abs(dx) + Math.abs(dy);
      if (pointers.size === 2) { const now = gap(); this.zoomBy(now / (spread || now)); spread = now; return; }
      if (mode === "turn") {
        this.turn.to -= dx * 0.008;
        this.pitch.to = clamp(this.pitch.to + dy * 0.006, 0.06, 1.5);
        return this.draw();
      }
      if (!mode || moved < 4) return;
      aim(e);
      const point = ray.ray.intersectPlane(mode.plane, new Vector3());
      const space = this.space!;
      const block = space.blocks.find((b) => b.id === (mode as { id: string }).id);
      if (!point || !block) return;
      const settle = (at: number, size: number, room: number) => {
        const far = Math.max(0, room - size);
        const to = clamp(at, 0, far);
        return to < SNAP ? 0 : far - to < SNAP ? far : Math.round(to);
      };
      block.left = settle(point.x - mode.dx, block.width, space.width);
      block.back = settle(point.z - mode.dz, block.depth, space.depth);
      this.place(block);
      this.measure();
      this.draw();
    };
    const up = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      if (mode === "turn" && moved < 4) this.onSelect(null);
      else if (mode && mode !== "turn" && moved >= 4) {
        const { id } = mode;
        const block = this.space!.blocks.find((b) => b.id === id);
        if (block) this.onMove(id, block.left, block.back);
      }
      mode = null;
    };
    // Plain scrolling still scrolls the panel. Pinching a trackpad arrives as ctrl + wheel.
    const wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.01)); } };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
    };
  }
}
