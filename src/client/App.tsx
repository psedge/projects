import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PAINTS, type Board, type Card, type Status } from "../shared/types";
import { api, type CardInput, type CardPatch } from "./api";
import { BoardView, type Sort } from "./BoardView";
import { Detail } from "./Detail";
import { onNewVersion } from "./live";
import { useMyName } from "./me";
import { RoomLayout } from "./RoomLayout";
import { Settings } from "./Settings";
import { Editable, Icon, Segmented, Toasts } from "./parts";
import { moveLocal, patchLocal, useBoard } from "./useBoard";
import { isTyping, useStored } from "./util";

const SORTS = [
  { value: "manual", label: "My order" },
  { value: "room", label: "Room" },
  { value: "easy", label: "Least effort" },
  { value: "hard", label: "Most effort" },
] as const satisfies { value: Sort; label: string }[];

const cardFromUrl = () => new URLSearchParams(location.search).get("card")?.replace(/^HOME-/i, "") ?? null;

function useTheme() {
  const [stored, setStored] = useStored("projects:theme", "");
  const [system, setSystem] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystem(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const dark = stored ? stored === "dark" : system;
  useEffect(() => { document.documentElement.dataset.theme = dark ? "dark" : "light"; }, [dark]);
  const toggle = () => {
    const next = dark ? "light" : "dark";
    if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) return setStored(next);
    document.startViewTransition(() => {
      document.documentElement.dataset.theme = next;
      setStored(next);
    });
  };
  return { dark, toggle };
}

function Rooms({ board, onChange, onAdd, onClose, onLayout }: {
  onLayout: (id: string) => void; board: Board; onChange: ReturnType<typeof useBoard>["change"]; onAdd: (name: string) => Promise<string | null>; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-rooms-button]")) onClose();
    };
    addEventListener("pointerdown", outside);
    return () => removeEventListener("pointerdown", outside);
  }, [onClose]);
  return (
    <motion.div ref={box} className="rooms" role="dialog" aria-label="Edit rooms" initial={{ opacity: 0, y: -8, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -8, scale: 0.97, transition: { duration: 0.12 } }} onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
      {board.rooms.map((r) => {
        const used = board.cards.some((c) => c.roomId === r.id);
        const next = PAINTS[(PAINTS.indexOf(r.paint) + 1) % PAINTS.length]!;
        const local = (patch: object) => (b: Board) => ({ ...b, rooms: b.rooms.map((x) => (x.id === r.id ? { ...x, ...patch } : x)) });
        return (
          <div key={r.id} className="rooms-row" data-paint={r.paint}>
            <button className="swatch-button" title="Change paint" aria-label={`Change paint for ${r.name}, now ${r.paint}`} onClick={() => void onChange(local({ paint: next }), () => api.patchRoom(r.id, { paint: next }))} />
            <Editable value={r.name} singleLine required maxLength={40} aria-label="Room name" onSave={(n) => void onChange(local({ name: n }), () => api.patchRoom(r.id, { name: n }))} />
            <button className="text-button" aria-label={`Layout for ${r.name}`} onClick={() => onLayout(r.id)}>{r.space ? `${r.space.width} × ${r.space.depth}` : "Set layout"}</button>
            <button className="icon-button" aria-label={`Delete ${r.name}`} disabled={used || board.rooms.length === 1} title={used ? "Has projects in it" : "Delete room"}
              onClick={() => void onChange((b) => ({ ...b, rooms: b.rooms.filter((x) => x.id !== r.id) }), () => api.deleteRoom(r.id))}><Icon name="trash" size={16} /></button>
          </div>
        );
      })}
      <form className="rooms-add" onSubmit={async (e) => { e.preventDefault(); if (name.trim() && (await onAdd(name.trim()))) setName(""); }}>
        <input value={name} maxLength={40} placeholder="New room" aria-label="New room" onChange={(e) => setName(e.target.value)} />
        <button className="button" type="submit" disabled={!name.trim()}>Add</button>
      </form>
    </motion.div>
  );
}

export function App() {
  const [toasts, setToasts] = useState<{ id: number; text: string }[]>([]);
  const toastId = useRef(0);
  const toast = useCallback((text: string) => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-2), { id, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  const { board, failed, refresh, change, paused, pending } = useBoard(toast);
  const theme = useTheme();
  const [sort, setSort] = useStored("projects:sort", "manual") as [Sort, (s: Sort) => void];
  const [filter, setFilter] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState<Status | null>(null);
  const [editingRooms, setEditingRooms] = useState(false);
  const [layoutId, setLayoutId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(cardFromUrl);
  const [finishedId, setFinishedId] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const name = useMyName();
  const [outdated, setOutdated] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  const open = useCallback((id: string | null) => {
    setOpenId(id);
    history.pushState(null, "", id ? `?card=HOME-${id}` : location.pathname);
  }, []);
  const closeRooms = useCallback(() => setEditingRooms(false), []);

  useEffect(() => {
    const back = () => setOpenId(cardFromUrl());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isTyping() || e.metaKey || e.ctrlKey || e.altKey || openId || layoutId) return;
      if (e.key === "n") { e.preventDefault(); setAdding("idea"); }
      if (e.key === "/") { e.preventDefault(); search.current?.focus(); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [openId, layoutId]);

  useEffect(() => onNewVersion(() => setOutdated(true)), []);
  useEffect(() => {
    // Load the new version by itself, but only when there is nothing on screen to lose.
    if (!outdated || openId || adding || editingRooms || layoutId || settings || query || filter) return;
    const timer = setInterval(() => { if (!pending.current && !paused.current && !isTyping()) location.reload(); }, 1500);
    return () => clearInterval(timer);
  }, [outdated, openId, adding, editingRooms, layoutId, settings, query, filter]);

  const visible = useMemo(() => {
    if (!board) return [];
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const names = new Map(board.rooms.map((r) => [r.id, r.name]));
    return board.cards.filter((c) => {
      if (filter && c.roomId !== filter) return false;
      const text = `${c.title} ${c.description} ${names.get(c.roomId)} ${c.blockedReason} home-${c.id}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [board, filter, query]);

  if (!board) {
    return (
      <div className="loading">
        {failed ? <><p>{failed}</p><button className="button primary" onClick={() => void refresh()}>Try again</button></> : <div className="loading-strip" aria-label="Loading">{PAINTS.slice(0, 5).map((p) => <i key={p} data-paint={p} />)}</div>}
      </div>
    );
  }

  const layoutRoom = board.rooms.find((r) => r.id === layoutId);
  const openCard = board.cards.find((c) => c.id === openId);
  const move = (id: string, status: Status, beforeId: string | null) => {
    if (status === "done" && board.cards.find((c) => c.id === id)?.status !== "done") {
      setFinishedId(id);
      setTimeout(() => setFinishedId((s) => (s === id ? null : s)), 1400);
    }
    void change(moveLocal(id, status, beforeId), () => api.moveCard(id, status, beforeId));
  };
  const patch = (id: string, values: CardPatch) => void change(patchLocal(id, values as Partial<Card>), () => api.patchCard(id, values));
  const addCard = (card: CardInput) => {
    void change(null, () => api.addCard(card));
    // A card hidden by the current filter would look as if it had vanished.
    if (filter && filter !== card.roomId) setFilter(null);
    setQuery("");
  };
  const addRoom = async (name: string) => (await change(null, () => api.addRoom(name)))?.id ?? null;
  const remove = (id: string) => {
    open(null);
    void change((b) => ({ ...b, cards: b.cards.filter((c) => c.id !== id) }), () => api.deleteCard(id));
  };

  return (
    <div className="app">
      <header className="top" inert={Boolean(openCard)}>
        <h1>House projects</h1>
        <label className="search"><Icon name="search" size={16} />
          <input ref={search} type="search" value={query} placeholder="Search" aria-label="Search projects" onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { setQuery(""); e.currentTarget.blur(); } }} />
        </label>
        <button className="icon-button" aria-label={theme.dark ? "Use light theme" : "Use dark theme"} onClick={theme.toggle}><Icon name={theme.dark ? "sun" : "moon"} /></button>
        <button className="icon-button" aria-label={name ? `Settings, signed as ${name}` : "Settings"} title={name || "Settings"} onClick={() => setSettings(true)}><Icon name="settings" /></button>
        <button className="button primary new-project" aria-label="New project" onClick={() => setAdding("idea")}><Icon name="plus" size={16} /><span>New project</span></button>
      </header>

      <div className="tools" inert={Boolean(openCard)}>
        <div className="filters" role="group" aria-label="Filter by room">
          <button className="chip" aria-pressed={!filter} onClick={() => setFilter(null)}>All rooms</button>
          {board.rooms.map((r) => {
            const count = board.cards.filter((c) => c.roomId === r.id && c.status !== "done").length;
            return (
              <button key={r.id} className="chip" data-paint={r.paint} aria-pressed={filter === r.id} onClick={() => setFilter(filter === r.id ? null : r.id)}>
                <i className="swatch" />{r.name}{count > 0 && <span className="chip-count">{count}</span>}
              </button>
            );
          })}
          <button className="chip chip-add" data-rooms-button aria-expanded={editingRooms} onClick={() => setEditingRooms(!editingRooms)}>Edit rooms</button>
        </div>
        <AnimatePresence>{editingRooms && <Rooms board={board} onChange={change} onAdd={addRoom} onClose={closeRooms} onLayout={(id) => { setEditingRooms(false); setLayoutId(id); }} />}</AnimatePresence>
        <div className="sort"><span>Sort by</span><Segmented label="Sort by" value={sort} options={SORTS} onChange={setSort} /></div>
      </div>

      {failed && <p className="offline" role="alert">{failed} Showing the last version loaded.</p>}

      <div className="board-wrap" inert={Boolean(openCard)}>
        <BoardView board={board} visible={visible} sort={sort} openId={openId} adding={adding} setAdding={setAdding} finishedId={finishedId}
          defaultRoom={filter ?? board.rooms[0]!.id} onOpen={open} onMove={move} onAdd={addCard} onAddRoom={addRoom} onDragging={(on) => { paused.current = on; }} />
      </div>

      <AnimatePresence>
        {openCard && (
          <Detail key={openCard.id} card={openCard} board={board} change={change} onPatch={(p) => patch(openCard.id, p)} onMove={(s) => move(openCard.id, s, null)}
            onDelete={() => remove(openCard.id)} onAddRoom={addRoom} onClose={() => open(null)} onError={toast} onSettings={() => setSettings(true)} />
        )}
      </AnimatePresence>
      <AnimatePresence>{layoutRoom && <RoomLayout key={layoutRoom.id} room={layoutRoom} change={change} onClose={() => setLayoutId(null)} />}</AnimatePresence>
      {settings && <Settings onClose={() => setSettings(false)} />}
      {outdated && <div className="outdated" role="status">There's a new version. <button onClick={() => location.reload()}>Reload</button></div>}
      <Toasts items={toasts} />
    </div>
  );
}
