import { AnimatePresence, motion } from "motion/react";
import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type TextareaHTMLAttributes } from "react";
import { findUrls, type Room } from "../shared/types";

const PATHS = {
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4",
  chat: "M5 5h14v10H11l-4 4v-4H5z",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4M15.5 9.5h.01",
  trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.4 1.4M17.6 17.6L19 19M5 19l1.4-1.4M17.6 6.4L19 5",
  moon: "M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10z",
  arrow: "M7 17L17 7M9 7h8v8",
  settings: "M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
  heart: "M12 20S4 15 4 9.3A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.3C20 15 12 20 12 20z",
  star: "M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z",
  thinking: "M8 15.5a4 4 0 0 1-.8-7.9 5.2 5.2 0 0 1 9.8-.5 4.25 4.25 0 0 1 .2 8.4zM7.6 18.1a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zM4.2 20.6h.01",
  undo: "M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9",
  redo: "M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h5",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  unlock: "M6 11h12v9H6zM8.5 11V7a3.5 3.5 0 0 1 6.8-1.2",
  label: "M5 8V5h14v3M12 5v14M9 19h6",
  versions: "M7 8.5v7M7 3.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM7 15.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM17 9.5c0 4.5-10 1.5-10 6",
  pencil: "M5 19l1-4L16 5l3 3L9 18z",
  check: "M5 12.5l4.5 4.5L19 7.5",
} as const;

export const Icon = ({ name, size = 18, filled }: { name: keyof typeof PATHS; size?: number; filled?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

/** Turns links in plain text into anchors. React escapes everything else. */
export function Linked({ text }: { text: string }) {
  const urls = findUrls(text);
  if (!urls.length) return <>{text}</>;
  const pattern = new RegExp(`(${urls.toSorted((a, b) => b.length - a.length).map((u) => u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`);
  return <>{text.split(pattern).map((part, i) => i % 2
    ? <a key={i} href={part} target="_blank" rel="noreferrer noopener">{part.replace(/^https?:\/\/(www\.)?/, "")}</a>
    : <Fragment key={i}>{part}</Fragment>)}</>;
}

export const Effort = ({ points }: { points: number }) => (
  <span className="effort" title="Effort">{points} {points === 1 ? "pt" : "pts"}</span>
);

/** A row of options with a underline that slides between them. */
export function Segmented<T extends string | number>({ label, value, options, onChange }: {
  label: string; value: T; options: readonly { value: T; label: ReactNode }[]; onChange: (value: T) => void;
}) {
  const id = useId();
  const group = useRef<HTMLDivElement>(null);
  const step = (e: React.KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const at = (options.findIndex((o) => o.value === value) + by + options.length) % options.length;
    onChange(options[at]!.value);
    group.current?.querySelectorAll("button")[at]?.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} ref={group} onKeyDown={step}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1}
          onClick={() => o.value !== value && onChange(o.value)}>
          {o.value === value && <motion.span layoutId={id} className="segmented-on" />}
          <span>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function RoomPicker({ rooms, value, onChange, onAdd }: {
  rooms: Room[]; value: string; onChange: (id: string) => void; onAdd?: (name: string) => Promise<string | null>;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const submit = async () => {
    if (!name.trim()) return setAdding(false);
    const id = await onAdd!(name.trim());
    if (!id) return;
    onChange(id);
    setName("");
    setAdding(false);
  };
  return (
    <div className="room-picker" role="group" aria-label="Room">
      {rooms.map((r) => (
        <button key={r.id} type="button" className="chip" aria-pressed={r.id === value} data-paint={r.paint} onClick={() => onChange(r.id)}>
          <i className="swatch" />{r.name}
        </button>
      ))}
      {onAdd && (adding ? (
        <input className="chip-input" autoFocus value={name} maxLength={40} placeholder="Room name" aria-label="New room name"
          onChange={(e) => setName(e.target.value)} onBlur={submit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === "Escape") { e.stopPropagation(); setName(""); setAdding(false); }
          }} />
      ) : (
        <button type="button" className="chip chip-add" onClick={() => setAdding(true)}><Icon name="plus" size={14} />Add room</button>
      ))}
    </div>
  );
}

export function GrowingText(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { inputRef?: React.Ref<HTMLTextAreaElement> }) {
  const { inputRef, ...rest } = props;
  const own = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const el = own.current!;
    el.style.height = "0";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [props.value]);
  return (
    <textarea rows={1} {...rest} ref={(el) => {
      own.current = el;
      if (typeof inputRef === "function") inputRef(el);
      else if (inputRef) inputRef.current = el;
    }} />
  );
}

/** Edits in place: saves on blur, restores on Escape. */
export function Editable({ value, onSave, required, singleLine, ...rest }: {
  value: string; onSave: (value: string) => void; required?: boolean; singleLine?: boolean;
} & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "onChange">) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  return (
    <GrowingText {...rest} value={draft}
      onChange={(e) => setDraft(singleLine ? e.target.value.replace(/\n/g, " ") : e.target.value)}
      onFocus={() => { focused.current = true; }}
      onBlur={() => {
        focused.current = false;
        const next = draft.trim();
        if (cancelled.current || (required && !next)) setDraft(value);
        else if (next !== value) onSave(next);
        cancelled.current = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") { e.stopPropagation(); cancelled.current = true; e.currentTarget.blur(); }
        if (e.key === "Enter" && (singleLine || e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.blur(); }
      }} />
  );
}

export function Toasts({ items }: { items: { id: number; text: string }[] }) {
  return (
    <div className="toasts" role="status">
      <AnimatePresence>
        {items.map((t) => (
          <motion.div key={t.id} layout className="toast" initial={{ opacity: 0, y: 24, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}>{t.text}</motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
