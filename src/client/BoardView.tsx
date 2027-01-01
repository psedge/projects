import { AnimatePresence, motion, useTransform } from "motion/react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { POINTS, STATUSES, STATUS_LABEL, type Board, type Card, type Room, type Status } from "../shared/types";
import type { CardInput } from "./api";
import { Effort, GrowingText, Icon, RoomPicker, Segmented } from "./parts";
import { useDrag, type Drag, type Target } from "./useDrag";
import { days, mediaUrl } from "./util";

export type Sort = "manual" | "room" | "easy" | "hard";

export function sortCards(cards: Card[], sort: Sort, rooms: Room[]): Card[] {
  const roomAt = new Map(rooms.map((r, i) => [r.id, i]));
  const by: Record<Sort, (a: Card, b: Card) => number> = {
    manual: () => 0,
    room: (a, b) => roomAt.get(a.roomId)! - roomAt.get(b.roomId)!,
    easy: (a, b) => a.points - b.points,
    hard: (a, b) => b.points - a.points,
  };
  return cards.toSorted((a, b) => by[sort](a, b) || a.order - b.order);
}

const EMPTY: Record<Status, string> = {
  idea: "Half-formed thoughts welcome. Press + to add one.",
  ready: "Decided and ready to start.",
  doing: "Nothing on the go.",
  blocked: "Nothing is stuck.",
  done: "Finished projects land here.",
};

const CardFace = memo(function CardFace({ card, room }: { card: Card; room: Room }) {
  const age = days(card.statusAt);
  const showAge = (card.status === "doing" || card.status === "blocked") && age >= 1;
  return (
    <>
      {card.cover && <div className="card-cover"><img src={mediaUrl(card.cover)} alt="" draggable={false} loading="lazy" /></div>}
      <div className="card-text">
        <h3>{card.title}</h3>
        {card.status === "blocked" && card.blockedReason && <p className="card-reason">{card.blockedReason}</p>}
        <div className="card-foot" data-paint={room.paint}>
          <i className="swatch" />
          <span className="card-room">{room.name}</span>
          <Effort points={card.points} />
          {showAge && <span>{age === 1 ? "1 day" : `${age} days`}</span>}
          {card.todo && <span className="card-todo" title={`${card.todo.done} of ${card.todo.total} to-dos done`}><Icon name="check" size={14} />{card.todo.done}/{card.todo.total}</span>}
          {card.comments > 0 && <span className="card-comments" title={`${card.comments} comments`}><Icon name="chat" size={14} />{card.comments}</span>}
        </div>
      </div>
    </>
  );
});

function Lifted({ drag, card, room }: { drag: Drag; card: Card; room: Room }) {
  const scale = useTransform(drag.lift, [0, 1], [1, 1.015]);
  const shadow = useTransform(drag.lift, [0, 1], [0, 1]);
  return createPortal(
    <motion.div className="card lifted" style={{ width: drag.width, x: drag.x, y: drag.y, rotate: drag.tilt, scale }}>
      <motion.div className="lifted-shadow" style={{ opacity: shadow }} />
      <CardFace card={card} room={room} />
    </motion.div>,
    document.body,
  );
}

function QuickAdd({ status, rooms, viewedRoom, onAdd, onAddRoom, onClose }: {
  status: Status; rooms: Room[]; /** The room the board is filtered to, if any. */ viewedRoom: string | null;
  onAdd: (card: CardInput) => void; onAddRoom: (name: string) => Promise<string | null>; onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [roomId, setRoom] = useState(viewedRoom ?? rooms[0]!.id);
  // The form can stay open while someone looks through the rooms. Going back to all rooms keeps the choice.
  useEffect(() => { if (viewedRoom) setRoom(viewedRoom); }, [viewedRoom]);
  const [points, setPoints] = useState<number>(3);
  const input = useRef<HTMLTextAreaElement>(null);
  const submit = () => {
    if (!title.trim()) return input.current?.focus();
    onAdd({ title: title.trim(), roomId, points, status });
    setTitle("");
    input.current?.focus();
  };
  return (
    <motion.form className="quick-add" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
      onSubmit={(e) => { e.preventDefault(); submit(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <div className="quick-add-inner">
        <GrowingText inputRef={input} autoFocus value={title} maxLength={160} placeholder="What needs doing?" aria-label="Project title"
          onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } }} />
        <RoomPicker rooms={rooms} value={roomId} onChange={setRoom} onAdd={onAddRoom} />
        <Segmented label="Effort" value={points} options={POINTS.map((p) => ({ value: p as number, label: p }))} onChange={setPoints} />
        <div className="quick-add-actions">
          <button className="button primary" type="submit">Add project</button>
          <button className="button" type="button" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </motion.form>
  );
}

/** A line in the room's colour, drawn once across a card when it is finished. */
const Finished = ({ paint }: { paint: string }) => (
  <motion.i className="finished" data-paint={paint} aria-hidden="true" initial={{ scaleX: 0, opacity: 1 }}
    animate={{ scaleX: 1, opacity: [1, 1, 0] }} transition={{ duration: 1.3, ease: [0.3, 0, 0.1, 1] }} />
);

export function BoardView({ board, visible, sort, openId, adding, setAdding, viewedRoom, finishedId, onOpen, onMove, onAdd, onAddRoom, onDragging }: {
  board: Board; visible: Card[]; sort: Sort; openId: string | null;
  adding: Status | null; setAdding: (status: Status | null) => void; viewedRoom: string | null; finishedId: string | null;
  onOpen: (id: string) => void; onMove: (id: string, status: Status, beforeId: string | null) => void;
  onAdd: (card: CardInput) => void; onAddRoom: (name: string) => Promise<string | null>; onDragging: (active: boolean) => void;
}) {
  const rooms = useMemo(() => new Map(board.rooms.map((r) => [r.id, r])), [board.rooms]);
  const columns = useMemo(() => {
    const sorted = sortCards(visible, sort, board.rooms);
    return Object.fromEntries(STATUSES.map((s) => [s, sorted.filter((c) => c.status === s)])) as Record<Status, Card[]>;
  }, [visible, sort, board.rooms]);
  const latest = useRef(columns);
  latest.current = columns;

  const { drag, start } = useDrag((id, target) => {
    const card = board.cards.find((c) => c.id === id);
    const others = latest.current[target.status].filter((c) => c.id !== id);
    if (!card) return;
    if (sort !== "manual") {
      if (card.status !== target.status) onMove(id, target.status, null);
      return;
    }
    const from = latest.current[card.status].findIndex((c) => c.id === id);
    if (card.status !== target.status || from !== target.index) onMove(id, target.status, others[target.index]?.id ?? null);
  }, onDragging);
  const dragged = drag && board.cards.find((c) => c.id === drag.id);

  /** Alt+arrows move the focused card, for anyone not using a mouse. */
  const onKey = (e: React.KeyboardEvent, card: Card, index: number) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); return onOpen(card.id); }
    if (!e.altKey) return;
    const sideways = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    const list = columns[card.status];
    let moved = false;
    if (sideways) {
      const status = STATUSES[STATUSES.indexOf(card.status) + sideways];
      if (status) { onMove(card.id, status, columns[status][index]?.id ?? null); moved = true; }
    } else if (e.key === "ArrowUp" && index > 0 && sort === "manual") {
      onMove(card.id, card.status, list[index - 1]!.id); moved = true;
    } else if (e.key === "ArrowDown" && index < list.length - 1 && sort === "manual") {
      onMove(card.id, card.status, list[index + 2]?.id ?? null); moved = true;
    }
    if (sideways || e.key.startsWith("Arrow")) e.preventDefault();
    if (moved) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-id="${card.id}"]`)?.focus());
  };

  return (
    <main className="board" data-board>
      {STATUSES.map((status) => {
        const cards = columns[status].filter((c) => c.id !== drag?.id);
        const total = cards.reduce((n, c) => n + c.points, 0);
        let slot = drag?.target.status === status ? drag.target.index : -1;
        if (slot >= 0 && sort !== "manual" && dragged) {
          slot = sortCards([...cards, { ...dragged, order: dragged.status === status ? dragged.order : Infinity }], sort, board.rooms)
            .findIndex((c) => c.id === dragged.id);
        }
        const items: (Card | "slot")[] = [...cards];
        if (slot >= 0) items.splice(slot, 0, "slot");
        return (
          <section key={status} className="column" data-status={status} data-over={slot >= 0 || undefined} aria-label={STATUS_LABEL[status]}>
            <header>
              <h2>{STATUS_LABEL[status]}</h2>
              <span className="column-count">{cards.length}</span>
              {total > 0 && <span className="column-points">{total} pts</span>}
              <button className="icon-button" aria-label={`Add to ${STATUS_LABEL[status]}`} onClick={() => setAdding(adding === status ? null : status)}>
                <Icon name="plus" />
              </button>
            </header>
            <motion.div className="column-list" data-column={status} layoutScroll>
              <AnimatePresence initial={false}>
                {adding === status && (
                  <QuickAdd key="add" status={status} rooms={board.rooms} viewedRoom={viewedRoom} onAdd={onAdd} onAddRoom={onAddRoom} onClose={() => setAdding(null)} />
                )}
              </AnimatePresence>
              <AnimatePresence initial={false} mode="popLayout">
                {items.map((item, index) => item === "slot" ? (
                  <div key="slot" className="slot" data-slot style={{ height: drag!.height }} />
                ) : (
                  <motion.article key={item.id} layout="position" className="card" data-card data-id={item.id} data-open={item.id === openId || undefined}
                    tabIndex={0} role="button" aria-label={`${item.title}, ${rooms.get(item.roomId)!.name}, ${item.points} points`}
                    initial={drag || finishedId === item.id ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
                    exit={drag ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: 6, transition: { duration: 0.16 } }}
                    onPointerDown={(e) => start(e, item.id, { status, index } satisfies Target)}
                    onClick={() => onOpen(item.id)} onKeyDown={(e) => onKey(e, item, index)}>
                    {finishedId === item.id && <Finished paint={rooms.get(item.roomId)!.paint} />}
                    <CardFace card={item} room={rooms.get(item.roomId)!} />
                  </motion.article>
                ))}
              </AnimatePresence>
              {items.length === 0 && adding !== status && <p className="column-empty">{EMPTY[status]}</p>}
            </motion.div>
          </section>
        );
      })}
      {drag && dragged && <Lifted drag={drag} card={dragged} room={rooms.get(dragged.roomId)!} />}
    </main>
  );
}
