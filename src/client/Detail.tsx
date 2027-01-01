import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import {
  findUrls, LIMITS, NOBODY, POINTS, STATUSES, STATUS_LABEL,
  type Board, type Card, type Comment, type Entry, type Image, type LinkPreview, type Plan, type Status, type Thread,
} from "../shared/types";
import { api, type CardPatch } from "./api";
import { useLive } from "./live";
import { Lightbox, type Zoomed } from "./Lightbox";
import { CardMeasurements } from "./Measurements";
import { Pictures } from "./Pictures";
import { canEdit, useMyName } from "./me";
import { byReaction, Responses } from "./Responses";
import { Todos } from "./Todos";
import { Editable, GrowingText, Icon, Linked, RoomPicker, Segmented } from "./parts";
import { ago, fullDate, mediaUrl, prepareImage, useStored, type Draft } from "./util";

export type Change = <T extends { board: Board }>(optimistic: null, request: () => Promise<T>) => Promise<T | null>;

/** Shows a change at once, then saves it. */
type Edit<T, Answer> = (next: (now: T) => T, request: () => Promise<Answer>) => Promise<void>;
export type EditPlan = Edit<Plan, { board: Board; plan: Plan }>;
type EditThread = Edit<Thread, { board: Board; thread: Thread }>;

const Preview = ({ link }: { link: LinkPreview }) => (
  <a className="preview" href={link.url} target="_blank" rel="noreferrer noopener" data-bare={!link.captured || undefined}>
    {link.image && <img src={mediaUrl(link.image)} alt="" loading="lazy" />}
    <span className="preview-text">
      <span className="preview-site">{link.site}<Icon name="arrow" size={13} /></span>
      <strong>{link.title || link.url.replace(/^https?:\/\/(www\.)?/, "")}</strong>
      {link.price && <span className="preview-price">{link.price}</span>}
      {link.description && <span className="preview-description">{link.description}</span>}
      <span className="preview-when" title={fullDate(link.capturedAt)}>
        {link.captured ? `As it was on ${new Date(link.capturedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}` : "This site doesn't allow previews"}
      </span>
    </span>
  </a>
);

function CommentView({ cardId, comment, edit, onZoom, onDelete }: { cardId: string; comment: Comment; edit: EditThread; onZoom: (image: Image) => void; onDelete: () => void }) {
  const [sure, setSure] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const me = useMyName() || NOBODY;
  const save = (next: (c: Comment) => Comment, request: () => Promise<never>) =>
    void edit((t) => ({ entries: t.entries.map((e) => (e.kind === "comment" && e.id === comment.id ? next(e) : e)) }), request);
  const empty = !draft?.trim() && !comment.images.length;
  const reword = () => {
    if (draft === null || empty) return;
    const body = draft.trim();
    setDraft(null);
    if (body === comment.body) return;
    const urls = findUrls(body);
    save((c) => ({ ...c, body, edited: new Date().toISOString(), links: c.links.filter((l) => urls.includes(l.url)) }), () => api.editComment(cardId, comment.id, body) as Promise<never>);
  };
  return (
    <div className="comment">
      <div className="comment-head">
        <strong>{comment.author}</strong>
        <time dateTime={comment.at} title={fullDate(comment.at)}>{ago(comment.at)}</time>
        {comment.edited && <span className="edited" title={fullDate(comment.edited)}>edited</span>}
        {canEdit(comment.author, me) && draft === null && <button className="text-button quiet" onClick={() => setDraft(comment.body)}>Edit</button>}
        <button className={sure ? "text-button danger" : "text-button quiet"} onBlur={() => setSure(false)} onClick={() => (sure ? onDelete() : setSure(true))}>
          {sure ? "Delete for good" : "Delete"}
        </button>
      </div>
      {draft !== null ? (
        <form className="comment-edit" onSubmit={(e) => { e.preventDefault(); reword(); }}>
          <GrowingText autoFocus value={draft} maxLength={LIMITS.body} aria-label="Edit post"
            onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.stopPropagation(); setDraft(null); }
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); reword(); }
            }} />
          <button type="button" className="text-button" onClick={() => setDraft(null)}>Cancel</button>
          <button type="submit" className="button primary" disabled={empty}>Save</button>
        </form>
      ) : comment.body && <p className="comment-body"><Linked text={comment.body} /></p>}
      {comment.images.length > 0 && (
        <div className="posted" data-count={Math.min(comment.images.length, 3)}>
          {comment.images.map((image) => (
            <button key={image.key} onClick={() => onZoom(image)} aria-label="View picture full size">
              <motion.img layoutId={image.key} src={mediaUrl(image)} width={image.width} height={image.height} alt="Posted picture" />
            </button>
          ))}
        </div>
      )}
      {comment.links.map((link) => <Preview key={link.url} link={link} />)}
      <Responses item={comment} label={`${comment.author}'s post`} path={`${cardId}/comments/${comment.id}`} render={(text) => <Linked text={text} />}
        save={save} />
    </div>
  );
}

function Composer({ cardId, change, onPosted, onError, onSettings }: {
  onSettings: () => void; cardId: string; change: Change; onPosted: (thread: Thread) => void; onError: (message: string) => void;
}) {
  const name = useMyName();
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const urls = findUrls(text).slice(0, LIMITS.linksPerComment);

  const held = useRef(drafts);
  held.current = drafts;
  useEffect(() => () => held.current.forEach((d) => URL.revokeObjectURL(d.url)), []);

  const attach = async (files: Iterable<File>) => {
    for (const file of [...files].filter((f) => f.type.startsWith("image/") || /\.hei[cf]$/i.test(f.name))) {
      try {
        const draft = await prepareImage(file);
        if (draft.blob.size > LIMITS.imageBytes) throw new Error(`${file.name} is over 8 MB.`);
        setDrafts((d) => (d.length < LIMITS.imagesPerComment ? [...d, draft] : d));
      } catch (error) {
        onError((error as Error).message);
      }
    }
  };

  const post = async () => {
    if (busy || (!text.trim() && !drafts.length)) return;
    setBusy(true);
    const result = await change(null, async () => {
      const images = await Promise.all(drafts.map(async (d) => ({ ...(await api.upload(cardId, d.blob)), width: d.width, height: d.height })));
      return api.comment(cardId, { body: text.trim(), images });
    });
    setBusy(false);
    if (!result) return;
    onPosted(result.thread);
    drafts.forEach((d) => URL.revokeObjectURL(d.url));
    setDrafts([]);
    setText("");
  };

  return (
    <form className="composer" data-over={over || undefined} aria-busy={busy}
      onSubmit={(e) => { e.preventDefault(); void post(); }}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void attach(e.dataTransfer.files); }}>
      <GrowingText value={text} maxLength={LIMITS.body} disabled={busy} aria-label="Comment"
        placeholder="Add a note, paste a link, or drop in a photo"
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); } }}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void post(); } }} />
      <AnimatePresence initial={false}>
        {drafts.length > 0 && (
          <motion.div className="drafts" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
            <AnimatePresence mode="popLayout">
              {drafts.map((d) => (
                <motion.div key={d.id} layout className="draft" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.8, opacity: 0 }}>
                  <img src={d.url} alt="Ready to post" />
                  {!busy && <button type="button" aria-label="Remove image" onClick={() => { setDrafts((all) => all.filter((x) => x.id !== d.id)); URL.revokeObjectURL(d.url); }}><Icon name="close" size={13} /></button>}
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.div>
        )}
        {busy && urls.length > 0 && (
          <motion.div key="capturing" className="capturing" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
            <span>Capturing {urls.map((u) => new URL(u).hostname.replace(/^www\./, "")).join(", ")}</span>
          </motion.div>
        )}
      </AnimatePresence>
      <div className="composer-foot">
        <input ref={picker} type="file" accept="image/*,.heic,.heif" multiple hidden data-testid="image-input"
          onChange={(e) => { void attach([...e.target.files!]); e.target.value = ""; }} />
        <button type="button" className="icon-button" aria-label="Attach images" disabled={busy} onClick={() => picker.current!.click()}><Icon name="image" /></button>
        <button type="button" className="author" onClick={onSettings}>{name ? `Posting as ${name}` : "Set your name"}</button>
        <button className="button primary" type="submit" disabled={busy || (!text.trim() && !drafts.length)}>{busy ? "Posting…" : "Post"}</button>
      </div>
    </form>
  );
}

const OFFLINE_POLL_MS = 5000;

type Order = "oldest" | "newest" | "reactions";
const marksOf = (e: Entry) => (e.kind === "comment" ? e : {});

type Tab = "thread" | "mockups" | "mood" | "measure";

export function Detail({ card, board, change, onPatch, onMove, onDelete, onAddRoom, onClose, onError, onSettings }: {
  onSettings: () => void; card: Card; board: Board; change: Change; onPatch: (patch: CardPatch) => void; onMove: (status: Status) => void;
  onDelete: () => void; onAddRoom: (name: string) => Promise<string | null>; onClose: () => void; onError: (message: string) => void;
}) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [zoomed, setZoomed] = useState<Zoomed | null>(null);
  const [sure, setSure] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [tab, setTab] = useState<Tab>("thread");
  const panel = useRef<HTMLDivElement>(null);
  const posts = useRef<HTMLElement>(null);
  const [stored, setOrder] = useStored("projects:thread-order", "oldest");
  const order: Order = stored === "newest" || stored === "reactions" ? stored : "oldest";
  const saving = useRef(0);
  const room = board.rooms.find((r) => r.id === card.roomId)!;

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      // Queued behind any pending move, so its history entry is included.
      api.thread(card.id).then((t) => current && !saving.current && setThread(t)).catch((e: Error) => current && onError(e.message));
    }, thread ? 350 : 0);
    return () => { current = false; clearTimeout(timer); };
  }, [card.id, card.comments, card.statusAt]);

  // Counts changes made here, so a slower answer from before one is thrown away.
  const edits = useRef(0);
  const keepPlan = (next: Plan) => { edits.current++; setPlan(next); };
  const edit = async <T,>(set: typeof setPlan | typeof setThread, next: (now: T) => T, request: () => Promise<{ board: Board }>, read: (answer: never) => T, fetchIt: () => Promise<T>) => {
    const put = set as React.Dispatch<React.SetStateAction<T | null>>;
    saving.current++;
    edits.current++;
    put((now) => now && next(now));
    const result = await change(null, request);
    edits.current++;
    if (--saving.current) return; // A later change is on its way, and its answer will include this one.
    if (result) return put(read(result as never));
    const truth = await fetchIt().catch(() => null);
    if (truth && !saving.current) put(truth);
  };
  const editPlan: EditPlan = (next, request) => edit(setPlan, next, request, (a: { plan: Plan }) => a.plan, () => api.plan(card.id));
  const editThread: EditThread = (next, request) => edit(setThread, next, request, (a: { thread: Thread }) => a.thread, () => api.thread(card.id));
  const keepThread = (next: Thread) => { edits.current++; setThread(next); };

  useEffect(() => {
    let current = true;
    api.plan(card.id).then((p) => current && setPlan(p)).catch((e: Error) => current && onError(e.message));
    return () => { current = false; };
  }, [card.id]);

  // Someone else, or an agent, may be working on this card at the same time.
  const asked = useRef(0);
  useLive((e) => e.card === card.id, async () => {
    if (saving.current) return false;
    const [turn, before] = [++asked.current, edits.current];
    const [p, t] = await Promise.all([api.plan(card.id), api.thread(card.id)]).catch(() => [null, null]);
    if (!p || !t || turn !== asked.current) return true;
    if (saving.current || edits.current !== before) return false;
    const same = <T,>(next: T) => (now: T | null) => (JSON.stringify(now) === JSON.stringify(next) ? now : next);
    setPlan(same(p));
    setThread(same(t));
    return true;
  }, OFFLINE_POLL_MS);

  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => back?.focus({ preventScroll: true });
  }, []);

  const trap = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return onClose();
    if (e.key !== "Tab" || zoomed) return;
    const stops = [...panel.current!.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),textarea:not(:disabled),input:not([hidden]):not(:disabled)")].filter((el) => el.tabIndex >= 0);
    const [first, last] = [stops[0], stops.at(-1)];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) { e.preventDefault(); last?.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
  };

  const remove = async (comment: Comment) => {
    const result = await change(null, () => api.deleteComment(card.id, comment.id));
    if (result) keepThread(result.thread);
  };

  const entry = (e: Entry) => e.kind === "move" ? (
    <p className="moved"><span>{STATUS_LABEL[e.from]}</span> to <strong>{STATUS_LABEL[e.to]}</strong> <time dateTime={e.at} title={fullDate(e.at)}>{ago(e.at)}</time>{e.author && e.author !== NOBODY && <> by {e.author}</>}</p>
  ) : <CommentView cardId={card.id} comment={e} edit={editThread} onZoom={setZoomed} onDelete={() => void remove(e)} />;

  const entries = thread?.entries ?? [];
  const newest = order === "oldest" ? entries : entries.toReversed();
  const sorted = order === "reactions" ? newest.toSorted((a, b) => byReaction(marksOf(a), marksOf(b))) : newest;

  const count = (label: string, n: number) => <>{label}{n > 0 && <span className="chip-count"> {n}</span>}</>;
  const tabs: { value: Tab; label: React.ReactNode }[] = [
    { value: "thread", label: count("Thread", card.comments) },
    { value: "mockups", label: count("Mock-ups", plan?.mockups.length ?? 0) },
    { value: "mood", label: count("Mood board", plan?.mood.length ?? 0) },
    { value: "measure", label: "Measurements" },
  ];

  return (
    <>
      <motion.div className="scrim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />
      <motion.div className="detail" data-wide={tab !== "thread" || undefined} role="dialog" aria-modal="true" aria-label={card.title} tabIndex={-1} ref={panel} onKeyDown={trap}
        initial={{ x: 56, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 56, opacity: 0, transition: { duration: 0.18 } }} transition={{ duration: 0.42, ease: [0.2, 0.8, 0.2, 1] }}>
        <header className="detail-head" data-paint={room.paint}>
          <span className="detail-key"><i className="swatch" />{room.name}<span>HOME-{card.id}</span></span>
          <button className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
          <Editable className="detail-title" aria-label="Title" value={card.title} required singleLine maxLength={LIMITS.title} onSave={(title) => onPatch({ title })} />
        </header>

        <div className="detail-body">
          <div className="field"><h3>Status</h3>
            <Segmented label="Status" value={card.status} options={STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} onChange={onMove} />
          </div>
          <AnimatePresence initial={false}>
            {card.status === "blocked" && (
              <motion.div className="reason" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
                <Editable aria-label="What is it waiting on?" placeholder="What is it waiting on?" value={card.blockedReason} singleLine maxLength={LIMITS.reason} onSave={(blockedReason) => onPatch({ blockedReason })} />
              </motion.div>
            )}
          </AnimatePresence>
          <div className="field"><h3>Room</h3><RoomPicker rooms={board.rooms} value={card.roomId} onChange={(roomId) => onPatch({ roomId })} onAdd={onAddRoom} /></div>
          <div className="field"><h3>Effort</h3><Segmented label="Effort" value={card.points} options={POINTS.map((p) => ({ value: p as number, label: p }))} onChange={(points) => onPatch({ points })} /></div>
          <Editable className="description" aria-label="Description" placeholder="Measurements, materials, who to call" value={card.description} maxLength={LIMITS.description} onSave={(description) => onPatch({ description })} />

          {plan && <div className="field"><h3>To do</h3><Todos cardId={card.id} plan={plan} edit={editPlan} /></div>}

          <div className="field wide tabs"><Segmented<Tab> label="Section" value={tab} options={tabs} onChange={setTab} /></div>
          {tab === "measure" && plan && <CardMeasurements cardId={card.id} room={room} plan={plan} change={change} onPlan={keepPlan} />}
          {(tab === "mockups" || tab === "mood") && plan && (
            <Pictures key={tab} section={tab} cardId={card.id} plan={plan} change={change} edit={editPlan} onPlan={keepPlan} onZoom={setZoomed} onError={onError} />
          )}

          {tab === "thread" && <>
          {card.comments > 1 && (
            <div className="thread-sort"><Segmented<Order> label="Sort thread" value={order} onChange={setOrder}
              options={[{ value: "oldest", label: "Oldest" }, { value: "newest", label: "Newest" }, { value: "reactions", label: "By reaction" }]} /></div>
          )}
          <section className="thread" aria-label="Thread" ref={posts}>
            {thread ? (
              <AnimatePresence initial={false}>
                {sorted.map((e) => (
                  <motion.div key={e.id} data-entry={e.id} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} className="entry">{entry(e)}</motion.div>
                ))}
              </AnimatePresence>
            ) : card.comments > 0 && <div className="thread-loading" aria-label="Loading thread" />}
          </section>
          <Composer onSettings={onSettings} cardId={card.id} change={change} onError={onError} onPosted={(t) => {
            keepThread(t);
            const made = t.entries.at(-1)!.id;
            setTimeout(() => posts.current?.querySelector(`[data-entry="${made}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 260);
          }} /></>}
          <footer className="detail-foot">
            <span title={fullDate(card.createdAt)}>Added {ago(card.createdAt)}</span>
            <button className={sure ? "text-button danger" : "text-button"} onBlur={() => setSure(false)} onClick={() => (sure ? onDelete() : setSure(true))}>
              {sure ? "Delete project and its thread" : "Delete project"}
            </button>
          </footer>
        </div>
      </motion.div>
      <AnimatePresence>{zoomed && <Lightbox key="zoom" image={zoomed} onClose={() => setZoomed(null)} />}</AnimatePresence>
    </>
  );
}
