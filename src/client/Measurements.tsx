import { useEffect, useRef, useState } from "react";
import { LIMITS, PAINTS, type Block, type Plan, type Space } from "../shared/types";
import { api } from "./api";
import type { Change } from "./Detail";
import { Icon } from "./parts";
import type { Room3D } from "./Room3D";

const START: Space = { width: 400, depth: 300, height: 240, blocks: [] };
const SAVE_MS = 700;

/** A number in centimetres. Commits when it makes sense, and reverts if left as nonsense. */
function Cm({ label, value, min = 1, onChange }: { label: string; value: number; min?: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="cm"><span>{label}</span>
      <input type="text" inputMode="decimal" value={draft ?? String(value)} aria-label={`${label}, cm`}
        onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          setDraft(null);
          onChange(Math.max(min, Math.min(LIMITS.centimetres, value + by * (e.shiftKey ? 10 : 1))));
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = Number(e.target.value.replace(",", "."));
          if (e.target.value.trim() && next >= min && next <= LIMITS.centimetres) onChange(Math.round(next * 10) / 10);
        }} />
    </label>
  );
}

const inside = (space: Space): Space => ({
  ...space,
  blocks: space.blocks.map((b) => ({
    ...b,
    left: Math.min(b.left, Math.max(0, space.width - b.width)),
    back: Math.min(b.back, Math.max(0, space.depth - b.depth)),
  })),
});

export function Measurements({ cardId, plan, change, onPlan }: { cardId: string; plan: Plan; change: Change; onPlan: (plan: Plan) => void }) {
  const [space, setSpace] = useState<Space>(plan.space ?? START);
  const [selected, setSelected] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const view = useRef<Room3D | null>(null);
  const latest = useRef(space);
  const chosen = useRef(selected);
  chosen.current = selected;
  const unsaved = useRef<ReturnType<typeof setTimeout> | null>(null);

  const save = useRef(() => {});
  save.current = () => {
    unsaved.current = null;
    void change(null, () => api.saveSpace(cardId, latest.current)).then((r) => r && onPlan(r.plan));
  };
  const edit = (next: (space: Space) => Space) => {
    latest.current = inside(next(latest.current));
    setSpace(latest.current);
    if (unsaved.current) clearTimeout(unsaved.current);
    unsaved.current = setTimeout(() => save.current(), SAVE_MS);
  };
  const editBlock = (id: string, patch: Partial<Block>) => edit((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
  const actions = useRef({ editBlock });
  actions.current = { editBlock };

  useEffect(() => {
    let gone = false;
    // Three.js is large, so it loads only when someone opens this tab.
    import("./Room3D").then(({ Room3D }) => {
      if (gone) return;
      view.current = new Room3D(canvas.current!, overlay.current!);
      view.current.onSelect = setSelected;
      view.current.onMove = (id, left, back) => actions.current.editBlock(id, { left, back });
      view.current.set(structuredClone(latest.current), chosen.current);
    }).catch(() => !gone && setBroken(true));
    return () => {
      gone = true;
      view.current?.dispose();
      view.current = null;
      if (unsaved.current) { clearTimeout(unsaved.current); save.current(); }
    };
  }, []);
  // The model moves its own copy while dragging, then reports where things landed.
  useEffect(() => view.current?.set(structuredClone(space), selected), [space, selected]);

  const add = () => {
    const id = crypto.randomUUID().slice(0, 8);
    edit((s) => ({
      ...s,
      blocks: [...s.blocks, {
        id, name: "", paint: PAINTS[(s.blocks.length * 3 + 9) % PAINTS.length]!, up: 0,
        width: Math.min(80, s.width), depth: Math.min(60, s.depth), height: Math.min(90, s.height),
        left: Math.round(Math.max(0, s.width - 80) / 2), back: Math.round(Math.max(0, s.depth - 60) / 2),
      }],
    }));
    setSelected(id);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-block="${id}"] .block-name`)?.focus());
  };

  const tooBig = (b: Block) => b.width > space.width || b.depth > space.depth || b.up + b.height > space.height;

  return (
    <div className="measure">
      <div className="room-view">
        <canvas ref={canvas} aria-label="3D model of the room. Everything in it is also listed below." role="img" />
        <div ref={overlay} className="room-labels" aria-hidden="true" />
        {broken && <p>This browser can't show the 3D view. The sizes below still work.</p>}
        <div className="room-tools">
          <button aria-label="Turn left" onClick={() => view.current?.turnBy(-Math.PI / 4)}>↺</button>
          <button aria-label="Turn right" onClick={() => view.current?.turnBy(Math.PI / 4)}>↻</button>
          <button aria-label="Zoom out" onClick={() => view.current?.zoomBy(0.8)}>−</button>
          <button aria-label="Zoom in" onClick={() => view.current?.zoomBy(1.25)}>+</button>
        </div>
      </div>

      <div className="measure-row">
        <h4>Room</h4>
        <Cm label="Width" value={space.width} onChange={(width) => edit((s) => ({ ...s, width }))} />
        <Cm label="Depth" value={space.depth} onChange={(depth) => edit((s) => ({ ...s, depth }))} />
        <Cm label="Height" value={space.height} onChange={(height) => edit((s) => ({ ...s, height }))} />
        <span className="measure-unit">cm</span>
      </div>

      {space.blocks.map((b) => (
        <div key={b.id} className="block" data-block={b.id} data-selected={b.id === selected || undefined} data-paint={b.paint} onFocus={() => setSelected(b.id)}>
          <div className="measure-row">
            <div className="block-head">
              <button className="swatch-button" aria-label={`Change colour, now ${b.paint}`} onClick={() => editBlock(b.id, { paint: PAINTS[(PAINTS.indexOf(b.paint) + 1) % PAINTS.length]! })} />
              <input className="block-name" value={b.name} maxLength={LIMITS.room} placeholder="Sofa, island, bath" aria-label="Name" onChange={(e) => editBlock(b.id, { name: e.target.value })} />
            </div>
            <Cm label="Width" value={b.width} onChange={(width) => editBlock(b.id, { width })} />
            <Cm label="Depth" value={b.depth} onChange={(depth) => editBlock(b.id, { depth })} />
            <Cm label="Height" value={b.height} onChange={(height) => editBlock(b.id, { height })} />
            <button className="icon-button" aria-label={`Remove ${b.name || "this"}`} onClick={() => { setSelected(null); edit((s) => ({ ...s, blocks: s.blocks.filter((x) => x.id !== b.id) })); }}><Icon name="close" size={15} /></button>
          </div>
          {b.id === selected && (
            <div className="measure-row block-place">
              <button className="text-button" onClick={() => editBlock(b.id, { width: b.depth, depth: b.width })}>Turn 90°</button>
              <Cm label="From left" min={0} value={b.left} onChange={(left) => editBlock(b.id, { left })} />
              <Cm label="From back" min={0} value={b.back} onChange={(back) => editBlock(b.id, { back })} />
              <Cm label="Off floor" min={0} value={b.up} onChange={(up) => editBlock(b.id, { up })} />
              <span />
            </div>
          )}
          {tooBig(b) && <p className="block-warning">Doesn't fit in this room</p>}
        </div>
      ))}
      <button className="button" disabled={space.blocks.length >= LIMITS.blocks} onClick={add}><Icon name="plus" size={15} />Add something to the room</button>
    </div>
  );
}
