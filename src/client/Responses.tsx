import { AnimatePresence, motion } from "motion/react";
import { useState, type ReactNode } from "react";
import { LIMITS, NOBODY, REACTIONS, type Reaction, type Reply, type Respondable } from "../shared/types";
import { api } from "./api";
import { canEdit, myName, useMyName } from "./me";
import { Icon } from "./parts";
import { fullDate } from "./util";

/** Most hearts first, then most stars, then most thinking. */
export const byReaction = (a: Respondable, b: Respondable) => {
  for (const r of REACTIONS) {
    const more = (b.marks?.[r]?.length ?? 0) - (a.marks?.[r]?.length ?? 0);
    if (more) return more;
  }
  return 0;
};

/** The same change the server makes, so it can be shown before the answer arrives. */
function react<T extends Respondable>(item: T, reaction: Reaction, on: boolean, name: string): T {
  const names = (item.marks?.[reaction] ?? []).filter((n) => n !== name && !(on && n === NOBODY));
  return { ...item, marks: { ...item.marks, [reaction]: on ? [...names, name] : names } };
}

/**
 * Reactions and one-line comments, under a mood board picture or a thread post.
 * `save` shows the change on this item at once, then sends it.
 */
export function Responses<T extends Respondable>({ item, label, path, compact, render, save }: {
  item: T; label: string; path: string; compact?: boolean; render: (text: string) => ReactNode;
  save: (next: (item: T) => T, request: () => Promise<never>) => void;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const me = useMyName() || NOBODY;
  const replies = item.replies ?? [];

  const add = () => {
    const body = draft.trim();
    if (!body) return;
    setDraft("");
    const reply: Reply = { id: crypto.randomUUID(), at: new Date().toISOString(), author: myName() || NOBODY, body };
    save((x) => ({ ...x, replies: [...(x.replies ?? []), reply] }), () => api.reply(path, reply));
  };
  const remove = (id: string) =>
    save((x) => ({ ...x, replies: x.replies?.filter((r) => r.id !== id) }), () => api.deleteReply(path, id));

  const reword = () => {
    const body = editing?.body.trim();
    const was = replies.find((r) => r.id === editing?.id);
    setEditing(null);
    if (!was || !body || body === was.body) return;
    save((x) => ({ ...x, replies: x.replies?.map((r) => (r.id === was.id ? { ...r, body, edited: new Date().toISOString() } : r)) }), () => api.editReply(path, was.id, body));
  };

  return (
    <div className="responses" data-compact={compact || undefined}>
      <ul>
        <AnimatePresence initial={false}>
          {replies.map((r) => (
            <motion.li key={r.id} initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28 }}>
              {editing?.id === r.id ? (
                <input className="note" autoFocus value={editing.body} maxLength={LIMITS.reply} aria-label="Edit comment" enterKeyHint="done"
                  onChange={(e) => setEditing({ id: r.id, body: e.target.value })} onBlur={reword}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); reword(); }
                    if (e.key === "Escape") { e.stopPropagation(); setEditing(null); }
                  }} />
              ) : (
                <p title={r.at && fullDate(r.at)}>{r.author !== NOBODY && <strong>{r.author}</strong>} {render(r.body)}{r.edited && <span className="edited" title={fullDate(r.edited)}> edited</span>}</p>
              )}
              {canEdit(r.author, me) && editing?.id !== r.id && (
                <button type="button" className="reply-edit" aria-label={`Edit comment: ${r.body}`} onClick={() => setEditing({ id: r.id, body: r.body })}><Icon name="pencil" size={13} /></button>
              )}
              <button type="button" aria-label={`Delete comment: ${r.body}`} onClick={() => remove(r.id)}><Icon name="close" size={13} /></button>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      <div className="respond">
        <input className="note" value={draft} maxLength={LIMITS.reply} placeholder="Add a comment" aria-label={`Comment on ${label}`} enterKeyHint="send"
          disabled={replies.length >= LIMITS.replies} onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); add(); }
            if (e.key === "Escape" && draft) { e.stopPropagation(); setDraft(""); }
          }} />
        <span className="reacts">
          {REACTIONS.map((r) => {
            const names = item.marks?.[r] ?? [];
            const mine = names.includes(me);
            const known = names.filter((n) => n !== NOBODY);
            return (
              <button key={r} type="button" className="react" aria-pressed={mine} data-used={names.length > 0 || undefined} aria-label={names.length ? `${r}, from ${names.join(", ")}` : r}
                title={names.length ? names.join(", ") : undefined}
                onClick={() => save((x) => react(x, r, !mine, me), () => api.react(path, r, !mine))}>
                <Icon name={r} size={17} filled={names.length > 0} />
                {known.length > 0 && <span className="react-names">{compact ? known.slice(0, 3).map((n) => [...n][0]!.toUpperCase()).join("") : known.join(", ")}</span>}
              </button>
            );
          })}
        </span>
      </div>
    </div>
  );
}
