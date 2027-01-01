import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BLOCK_DEFAULTS, FINISHES, LIMITS, PAINTS, SHAPES, setStage, SPACE_DEFAULTS, STAGES, TINTS, upgradeSpace,
  type Block, type Finish, type Plan, type Room, type Shape, type Space, type Stage, type Surface, type Tint, type Version,
} from "../shared/types";
import { api } from "./api";
import type { Change } from "./Detail";
import { Icon } from "./parts";
import { Versions } from "./Versions";
import type { Room3D } from "./Room3D";
import { isTyping, useStored } from "./util";

const START: Space = { width: 400, depth: 300, height: 240, blocks: [], ...SPACE_DEFAULTS };
const SAVE_MS = 700;

/** A number in centimetres. Commits when it makes sense, and reverts if left as nonsense. */
function Cm({ label, value, locked, min = 1, max = LIMITS.centimetres, onChange }: { label: string; value: number; locked?: boolean; min?: number; max?: number; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="cm"><span>{label}</span>
      <input type="text" inputMode="decimal" value={draft ?? String(value)} aria-label={`${label}, cm`} disabled={locked}
        onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
        onKeyDown={(e) => {
          const by = { ArrowUp: 1, ArrowDown: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          setDraft(null);
          onChange(Math.max(min, Math.min(max, value + by * (e.shiftKey ? 10 : 1))));
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = Number(e.target.value.replace(",", "."));
          if (e.target.value.trim() && next >= min && next <= max) onChange(Math.round(next * 10) / 10);
        }} />
    </label>
  );
}

const SHAPE_NAME: Record<Shape, string> = { box: "Plain block", drawers: "Drawers", shelves: "Bookshelf", cushion: "Cushion", sofabed: "Wall sofa bed", door: "Door", window: "Window", ring: "Ring lamp", bike: "Bicycle", pegboard: "Pegboard", roll: "Rolled mat" };
const STAGE_NAME: Record<Stage, string> = { wall: "On the wall", sofa: "Sofa", bed: "Bed" };
const FINISH_NAME: Record<Finish, string> = {
  plain: "Painted", plaster: "Plaster", oak: "Oak", walnut: "Walnut", parquet: "Herringbone", linen: "Linen", jute: "Jute",
  metro: "Metro tile", square: "Square tile", zellige: "Zellige tile", checker: "Chequered tile", terrazzo: "Terrazzo",
};
/** Wood and jute come in their own colour. */
const OWN_COLOUR: readonly Finish[] = ["oak", "walnut", "parquet", "jute"];

function Pick<T extends string>({ label, value, options, names, onChange }: { label: string; value: T; options: readonly T[]; names: Record<T, string>; onChange: (value: T) => void }) {
  return (
    <label className="cm"><span>{label}</span>
      <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value as T)}>{options.map((o) => <option key={o} value={o}>{names[o]}</option>)}</select>
    </label>
  );
}

function SurfacePicker({ label, value, onChange }: { label: string; value: Surface; onChange: (value: Surface) => void }) {
  return (
    <div className="surface">
      <Pick label={label} value={value.finish} options={FINISHES} names={FINISH_NAME} onChange={(finish) => onChange({ ...value, finish })} />
      {!OWN_COLOUR.includes(value.finish) && <Tints label={`${label} colour`} value={value.tint} onChange={(tint) => onChange({ ...value, tint })} />}
    </div>
  );
}

const Tints = ({ label, value, onChange }: { label: string; value: Tint; onChange: (tint: Tint) => void }) => (
  <div className="tints" role="group" aria-label={label}>
    {TINTS.map((t) => <button key={t} type="button" data-paint={t} aria-label={t} title={t} aria-pressed={t === value} onClick={() => onChange(t)} />)}
  </div>
);

const inside = (space: Space): Space => ({
  ...space,
  blocks: space.blocks.map((b) => ({
    ...b,
    left: Math.min(b.left, Math.max(0, space.width - b.width)),
    back: Math.min(b.back, Math.max(0, space.depth - b.depth)),
  })),
});

/** The same layout gives the same text, whatever order its fields are in. */
const print = (space: Space) => JSON.stringify(upgradeSpace(space), (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

/** The layout alone, for telling whether two designs are the same. */
const bare = (space: Space) => print({ ...space, locked: false, version: undefined });

interface History { past: Space[]; now: Space; future: Space[] }
/** Kept until the page is reloaded, so a slip can still be undone after closing the card. */
const histories = new Map<string, History>();
const STEPS = 100;
/** Edits to one field this close together, such as typing a number, are undone together. */
const TOGETHER_MS = 1000;

const sized = (s: Space) => `${s.width} × ${s.depth} × ${s.height}`;

/** Asks once more before replacing something that can't be brought back. */
function Sure({ label, sure, ask, onClick }: { label: string; sure: string; ask: boolean; onClick: () => void }) {
  const [asked, setAsked] = useState(false);
  return (
    <button type="button" className={asked ? "text-button danger" : "text-button"} onBlur={() => setAsked(false)}
      onClick={() => { if (ask && !asked) return setAsked(true); setAsked(false); onClick(); }}>{asked ? sure : label}</button>
  );
}

/** A project's measurements. They come from its room until something here is changed. */
export function CardMeasurements({ cardId, room, plan, change, onPlan }: { cardId: string; room: Room; plan: Plan; change: Change; onPlan: (plan: Plan) => void }) {
  const keep = (result: { plan: Plan } | null) => { if (result) onPlan(result.plan); return result; };
  const { space: own } = plan;
  return (
    <Measurements id={`card:${cardId}`} own={own} follow={async () => keep(await change(null, () => api.clearSpace(cardId)))} inherited={room.space} save={async (space) => keep(await change(null, () => api.saveSpace(cardId, space)))}
      snap={async (take) => keep(await change(null, async () => {
        const { blob, width, height } = await take();
        const { key } = await api.upload(cardId, blob);
        return api.addPictures(cardId, "mockups", [{ key, width, height }]);
      }))}
      versions={{
        list: plan.versions,
        add: async (version) => keep(await change(null, () => api.addVersion(cardId, version))),
        remove: async (versionId) => keep(await change(null, () => api.deleteVersion(cardId, versionId))),
      }}
      note={({ space, edit, instead }) => (
        <div className="layout-note" role="status">
          {own ? (
            <>
              <span>This project has its own layout.</span>
              {room.space && sized(room.space) !== sized(space) && (
                <button type="button" className="text-button" onClick={() => edit((s) => ({ ...s, width: room.space!.width, depth: room.space!.depth, height: room.space!.height }))}>Use {room.name}'s size, {sized(room.space)}</button>
              )}
              {room.space && <Sure ask label={`Go back to ${room.name}'s`} sure="Discard this project's layout" onClick={() => void instead(async () => keep(await change(null, () => api.clearSpace(cardId))))} />}
              <Sure ask={Boolean(room.space)} label={`Use for all of ${room.name}`} sure={`Replace ${room.name}'s layout`} onClick={() => void instead(async (latest) => {
                // The room now holds this layout, so the project can go back to following it.
                if (!(await change(null, () => api.saveRoomSpace(room.id, latest)))) return null;
                return keep(await change(null, () => api.clearSpace(cardId)));
              })} />
            </>
          ) : room.space ? <span>This is {room.name}'s layout. Change anything and this project keeps its own copy.</span>
            : <span>{room.name} has no layout yet, so this is an example size.</span>}
        </div>
      )} />
  );
}

interface Note {
  space: Space;
  edit: (next: (space: Space) => Space) => void;
  /** Runs something in place of the save that is waiting, and saves after all if it fails. */
  instead: (run: (latest: Space) => Promise<unknown>) => Promise<void>;
}

export function Measurements({ id, own, inherited, follow, save: send, snap: keepView, versions, note }: {
  versions?: { list: Version[]; add: (version: { id: string; name: string; space: Space }) => Promise<unknown>; remove: (id: string) => Promise<unknown> };
  /** What the undo history belongs to. */
  id: string; own: Space | null; /** Goes back to following the room, once there is nothing different left. */ follow?: () => Promise<unknown>; inherited?: Space; save: (space: Space) => Promise<unknown>;
  snap?: (take: Room3D["snapshot"]) => Promise<unknown>; note?: (tools: Note) => React.ReactNode;
}) {
  // A lock belongs to the layout it was set on, so a project can still move things in its own copy.
  const source = useMemo(() => own ?? (inherited ? { ...inherited, locked: false } : START), [own, inherited]);
  const [history] = useState(() => {
    const kept = histories.get(id) ?? { past: [], now: upgradeSpace(source), future: [] };
    histories.set(id, kept);
    return kept;
  });
  const step = (next: Space) => {
    history.past = [...history.past, history.now].slice(-STEPS);
    history.now = next;
    history.future = [];
  };
  const last = useRef({ tag: "", at: 0 });
  const echo = useRef(false);
  const [labels, setLabels] = useStored("projects:labels", "on");
  const [space, setSpace] = useState<Space>(() => upgradeSpace(source));
  const [selected, setSelected] = useState<string | null>(null);
  const [broken, setBroken] = useState(false);
  const [saving, setSaving] = useState<"" | "saving" | "saved">("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const view = useRef<Room3D | null>(null);
  const latest = useRef(space);
  const chosen = useRef(selected);
  chosen.current = selected;
  const unsaved = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sending = useRef(0);
  const [settled, setSettled] = useState(0);
  // Take in changes made elsewhere, unless there is work here still to be saved.
  useEffect(() => {
    if (unsaved.current || sending.current) return;
    const next = upgradeSpace(source);
    const mine = echo.current;
    echo.current = false;
    if (print(next) === print(history.now) && print(next) === print(latest.current)) return;
    // A change made elsewhere can be undone here too. Our own save coming back is not a change.
    if (mine) history.now = next; else if (print(next) !== print(history.now)) step(next);
    latest.current = next;
    setSpace(next);
  }, [source, settled]);

  const save = useRef(() => {});
  save.current = () => {
    unsaved.current = null;
    sending.current++;
    // A failed save stays on screen, to be sent with the next edit.
    const same = follow && inherited && print(latest.current) === print({ ...inherited, locked: false });
    void (same ? follow() : send(latest.current)).then((ok) => { sending.current--; echo.current = Boolean(ok); if (ok) setSettled((n) => n + 1); });
  };
  const instead = async (run: (latest: Space) => Promise<unknown>) => {
    const waiting = unsaved.current;
    if (waiting) clearTimeout(waiting);
    unsaved.current = null;
    sending.current++;
    const ok = await run(latest.current);
    sending.current--;
    if (ok) setSettled((n) => n + 1);
    else if (waiting && !unsaved.current) save.current();
  };
  const show = (next: Space) => {
    latest.current = next;
    setSpace(next);
    if (unsaved.current) clearTimeout(unsaved.current);
    unsaved.current = setTimeout(() => save.current(), SAVE_MS);
  };
  /** Edits with the same tag, in quick succession, become one step to undo. */
  const edit = (next: (space: Space) => Space, tag = "") => {
    const now = inside(next(latest.current));
    if (print(now) === print(latest.current)) return;
    if (tag && tag === last.current.tag && Date.now() - last.current.at < TOGETHER_MS) { history.now = now; history.future = []; } else step(now);
    last.current = { tag, at: Date.now() };
    show(now);
  };
  const travel = (from: "past" | "future", to: "past" | "future") => {
    const next = history[from].at(-1);
    if (!next) return;
    history[from] = history[from].slice(0, -1);
    history[to] = [...history[to], history.now];
    // The lock is a setting, not an edit, so it stays as it is.
    history.now = { ...next, locked: latest.current.locked };
    last.current = { tag: "", at: 0 };
    if (!next.blocks.some((b) => b.id === chosen.current)) setSelected(null);
    show(history.now);
  };
  const undo = () => travel("past", "future");
  const redo = () => travel("future", "past");
  const keys = useRef({ undo, redo });
  keys.current = { undo, redo };
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z" || isTyping()) return;
      e.preventDefault();
      if (e.shiftKey) keys.current.redo(); else keys.current.undo();
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  }, []);
  const [choosing, setChoosing] = useState(false);
  const closeVersions = useCallback(() => setChoosing(false), []);
  const keepAs = async (name: string) => {
    const version = crypto.randomUUID();
    let done = false;
    await instead(async (now) => {
      done = Boolean(await versions!.add({ id: version, name, space: now }));
      if (!done) return null;
      history.now = { ...history.now, version };
      latest.current = { ...latest.current, version };
      setSpace(latest.current);
      return true;
    });
    return done;
  };
  const open = async (v: Version) => {
    const now = bare(latest.current);
    const mine = now !== bare(inherited ?? START) && !versions!.list.some((x) => bare(x.space) === now);
    // Anything not saved yet becomes a version of its own, so switching never loses work.
    if (mine && !(await keepAs(`Before ${v.name}`.slice(0, LIMITS.versionName)))) return;
    edit(() => ({ ...v.space, version: v.id, locked: latest.current.locked }));
    setSelected(null);
  };
  const shown = choosing && versions ? bare(space) : "";
  const lock = () => {
    history.now = { ...latest.current, locked: !latest.current.locked };
    show(history.now);
  };
  const editBlock = (id: string, patch: Partial<Block>) => edit((s) => ({ ...s, blocks: s.blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)) }), `${id} ${Object.keys(patch)}`);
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
        ...BLOCK_DEFAULTS, id, name: "", paint: PAINTS[(s.blocks.length * 3 + 9) % PAINTS.length]!, up: 0,
        width: Math.min(80, s.width), depth: Math.min(60, s.depth), height: Math.min(90, s.height),
        left: Math.round(Math.max(0, s.width - 80) / 2), back: Math.round(Math.max(0, s.depth - 60) / 2),
      }],
    }));
    setSelected(id);
    requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-block="${id}"] .block-name`)?.focus());
  };

  const snap = async () => {
    setSaving("saving");
    const result = await keepView!(() => view.current!.snapshot());
    setSaving(result ? "saved" : "");
    setTimeout(() => setSaving(""), 2200);
  };

  /** Sets something down on the highest thing underneath it. */
  const rest = (b: Block) => {
    const under = space.blocks.filter((o) => o.id !== b.id && o.up + o.height <= Math.max(b.up, 0) + b.height + o.height
      && o.left < b.left + b.width && b.left < o.left + o.width && o.back < b.back + b.depth && b.back < o.back + o.depth && o.shape !== "shelves");
    editBlock(b.id, { up: Math.max(0, ...under.map((o) => o.up + o.height)) });
  };

  const tooBig = (b: Block) => b.width > space.width || b.depth > space.depth || b.up + b.height > space.height;

  return (
    <div className="measure">
      <div className="room-view">
        <canvas ref={canvas} aria-label="3D model of the room. Everything in it is also listed below." role="img" />
        <div ref={overlay} className="room-labels" data-off={labels === "off" || undefined} aria-hidden="true" />
        {broken && <p>This browser can't show the 3D view. The sizes below still work.</p>}
        <div className="room-options">
          <button className="icon-button" aria-label="Undo" title="Undo" disabled={!history.past.length} onClick={undo}><Icon name="undo" /></button>
          <button className="icon-button" aria-label="Redo" title="Redo" disabled={!history.future.length} onClick={redo}><Icon name="redo" /></button>
          {versions && <button className="icon-button" data-versions-button aria-label="Versions" title="Versions" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}><Icon name="versions" /></button>}
          <button className="icon-button" aria-label="Lock positions" title={space.locked ? "Positions are locked" : "Lock positions"} aria-pressed={Boolean(space.locked)} onClick={lock}><Icon name={space.locked ? "lock" : "unlock"} /></button>
          <button className="icon-button" aria-label="Labels" title={labels === "off" ? "Show labels" : "Hide labels"} aria-pressed={labels !== "off"} onClick={() => setLabels(labels === "off" ? "on" : "off")}><Icon name="label" /></button>
        </div>
        {choosing && versions && (
          <Versions versions={versions.list} base={space.version} onSave={keepAs} onOpen={(v) => void open(v)} onDelete={(v) => void versions.remove(v.id)} onClose={closeVersions}
            current={(versions.list.find((v) => v.id === space.version && bare(v.space) === shown) ?? versions.list.findLast((v) => bare(v.space) === shown))?.id} />
        )}
        <div className="room-views">
          <button onClick={() => view.current?.look(0, 0.1)}>Front</button>
          <button onClick={() => view.current?.look(0.62, 0.5)}>Corner</button>
          <button onClick={() => view.current?.look(0, 1.5)}>Above</button>
          {keepView && <button disabled={broken || saving !== ""} onClick={() => void snap()}>{saving === "saving" ? "Saving" : saving === "saved" ? "Saved to mock-ups" : "Save as mock-up"}</button>}
        </div>
        <div className="room-tools">
          <button aria-label="Turn left" onClick={() => view.current?.turnBy(-Math.PI / 4)}>↺</button>
          <button aria-label="Turn right" onClick={() => view.current?.turnBy(Math.PI / 4)}>↻</button>
          <button aria-label="Zoom out" onClick={() => view.current?.zoomBy(0.8)}>−</button>
          <button aria-label="Zoom in" onClick={() => view.current?.zoomBy(1.25)}>+</button>
        </div>
      </div>

      {note?.({ space, edit, instead })}
      <div className="measure-row">
        <h4>Room</h4>
        <Cm label="Width" value={space.width} onChange={(width) => edit((s) => ({ ...s, width }), "width")} />
        <Cm label="Depth" value={space.depth} onChange={(depth) => edit((s) => ({ ...s, depth }), "depth")} />
        <Cm label="Height" value={space.height} onChange={(height) => edit((s) => ({ ...s, height }), "height")} />
        <span className="measure-unit">cm</span>
      </div>
      <div className="surfaces">
        <SurfacePicker label="Walls" value={space.walls} onChange={(walls) => edit((s) => ({ ...s, walls }))} />
        <SurfacePicker label="Floor" value={space.floor} onChange={(floor) => edit((s) => ({ ...s, floor }))} />
      </div>

      {space.blocks.map((b) => (
        <div key={b.id} className="block" data-block={b.id} data-selected={b.id === selected || undefined} data-paint={b.paint} onFocus={() => setSelected(b.id)}>
          <div className="measure-row">
            <div className="block-head">
              <i className="block-swatch" data-finish={b.finish} />
              <input className="block-name" value={b.name} maxLength={LIMITS.room} placeholder="Sofa, island, bath" aria-label="Name" onChange={(e) => editBlock(b.id, { name: e.target.value })} />
            </div>
            <Cm label="Width" value={b.width} onChange={(width) => editBlock(b.id, { width })} />
            <Cm label="Depth" value={b.depth} onChange={(depth) => editBlock(b.id, { depth })} />
            <Cm label="Height" value={b.height} onChange={(height) => editBlock(b.id, { height })} />
            <button className="icon-button" aria-label={`Remove ${b.name || "this"}`} onClick={() => { setSelected(null); edit((s) => ({ ...s, blocks: s.blocks.filter((x) => x.id !== b.id) })); }}><Icon name="close" size={15} /></button>
          </div>
          {/* Above the rest, so opening those does not move it from under a click. */}
          {b.shape === "sofabed" && (
            <div className="stages" role="group" aria-label={`${b.name || "Sofa bed"} position`}>
              {STAGES.map((s) => <button key={s} type="button" aria-pressed={s === b.stage} disabled={space.locked} onClick={() => editBlock(b.id, setStage(b, s))}>{STAGE_NAME[s]}</button>)}
            </div>
          )}
          {b.id === selected && (
            <>
              <div className="measure-row block-more">
                <div className="block-actions">
                  <button className="text-button" disabled={space.locked} onClick={() => editBlock(b.id, { width: b.depth, depth: b.width, turn: (b.turn + 90) % 360 })}>Turn 90°</button>
                  <button className="text-button" disabled={space.locked} onClick={() => rest(b)}>Rest on top</button>
                </div>
                <Cm label="From left" locked={space.locked} min={0} value={b.left} onChange={(left) => editBlock(b.id, { left })} />
                <Cm label="From back" locked={space.locked} min={0} value={b.back} onChange={(back) => editBlock(b.id, { back })} />
                <Cm label="Off floor" locked={space.locked} min={0} value={b.up} onChange={(up) => editBlock(b.id, { up })} />
                <span />
              </div>
              <div className="block-look">
                <Pick label="Shape" value={b.shape} options={SHAPES} names={SHAPE_NAME} onChange={(shape) => editBlock(b.id, shape === "sofabed" && !space.locked ? setStage({ ...b, shape }, b.stage) : { shape })} />
                <Pick label="Finish" value={b.finish} options={FINISHES} names={FINISH_NAME} onChange={(finish) => editBlock(b.id, { finish })} />
                {b.shape === "door" && <label className="check"><input type="checkbox" checked={b.flip} onChange={(e) => editBlock(b.id, { flip: e.target.checked })} />Hinges on the right, from inside</label>}
                {b.shape === "drawers" && <>
                  <Cm label="Drawers" value={b.parts} max={12} onChange={(n) => editBlock(b.id, { parts: Math.round(n) })} />
                  <Cm label="Margin" min={0} value={b.margin} onChange={(margin) => editBlock(b.id, { margin })} />
                  <Cm label="Pulled out" min={0} value={b.open} onChange={(open) => editBlock(b.id, { open })} />
                </>}
                {b.shape === "shelves" && <>
                  <Cm label="Rows" value={b.parts} max={12} onChange={(n) => editBlock(b.id, { parts: Math.round(n) })} />
                  <label className="check"><input type="checkbox" checked={b.filled} onChange={(e) => editBlock(b.id, { filled: e.target.checked })} />Books</label>
                </>}
                {!OWN_COLOUR.includes(b.finish) && <Tints label="Colour" value={b.paint} onChange={(paint) => editBlock(b.id, { paint })} />}
              </div>
            </>
          )}
          {tooBig(b) && <p className="block-warning">Doesn't fit in this room</p>}
        </div>
      ))}
      <button className="button" disabled={space.locked || space.blocks.length >= LIMITS.blocks} onClick={add}><Icon name="plus" size={15} />{space.locked ? "Unlock positions to add something" : "Add something to the room"}</button>
    </div>
  );
}
