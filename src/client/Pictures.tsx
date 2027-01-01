import { AnimatePresence, motion } from "motion/react";
import { useRef, useState } from "react";
import { LIMITS, REACTIONS, type Comment, type Picture, type PinChoice, type Plan, type Reaction, type Section, type Thread } from "../shared/types";
import { api } from "./api";
import type { Change, EditPlan } from "./Detail";
import type { Zoomed } from "./Lightbox";
import { Icon, Linked, Segmented } from "./parts";
import { Responses } from "./Responses";
import { mediaUrl, prepareImage } from "./util";

type Props = {
  cardId: string; plan: Plan; section: Section; thread: Thread | null; change: Change; edit: EditPlan;
  onPlan: (plan: Plan) => void; onZoom: (image: Zoomed) => void; onError: (message: string) => void;
};

type Order = "newest" | "reactions";
/** Most hearts first, then most stars, then most thinking. */
const byReaction = (a: Picture, b: Picture) => {
  for (const r of REACTIONS) {
    const more = (b.marks?.[r]?.length ?? 0) - (a.marks?.[r]?.length ?? 0);
    if (more) return more;
  }
  return 0;
};

/** The mock-ups gallery and the mood board: the same wall of pictures, filled differently. */
export function Pictures({ cardId, plan, section, thread, change, edit, onPlan, onZoom, onError }: Props) {
  const [busy, setBusy] = useState("");
  const [link, setLink] = useState("");
  const [choices, setChoices] = useState<PinChoice[] | null>(null);
  const [taken, setTaken] = useState<Record<string, "pulling" | "done">>({});
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const mood = section === "mood";
  const [only, setOnly] = useState<Reaction | null>(null);
  const [order, setOrder] = useState<Order>("newest");
  const all = plan[section];
  const marked = (r: Reaction) => all.filter((p) => p.marks?.[r]?.length).length;
  const filter = only && marked(only) ? only : null; // Taking off the last one lifts the filter.
  const shown = all.toReversed().filter((p) => !filter || p.marks?.[filter]?.length);
  const pictures = order === "reactions" ? shown.toSorted(byReaction) : shown;
  const posted = mood ? [] : (thread?.entries ?? []).filter((e): e is Comment => e.kind === "comment").flatMap((c) => c.images).toReversed();

  const upload = async (files: Iterable<File>) => {
    const images = [...files].filter((f) => f.type.startsWith("image/") || /\.hei[cf]$/i.test(f.name));
    for (const [i, file] of images.entries()) {
      setBusy(images.length > 1 ? `Adding ${i + 1} of ${images.length}` : "Adding picture");
      try {
        const draft = await prepareImage(file);
        URL.revokeObjectURL(draft.url);
        if (draft.blob.size > LIMITS.imageBytes) throw new Error(`${file.name} is over 8 MB.`);
        const result = await change(null, async () => {
          const { key } = await api.upload(cardId, draft.blob);
          return api.addPictures(cardId, section, [{ key, width: draft.width, height: draft.height }]);
        });
        if (result) onPlan(result.plan);
      } catch (error) {
        onError((error as Error).message);
      }
    }
    setBusy("");
  };

  const pull = async () => {
    const url = link.trim();
    if (!url || busy) return;
    setBusy("Fetching the picture");
    try {
      const found = await api.pull(cardId, url);
      if ("choices" in found) { setChoices(found.choices); setTaken({}); }
      else { onPlan(found.plan); void change(null, async () => found); }
      setLink("");
    } catch (error) {
      onError((error as Error).message);
    }
    setBusy("");
  };

  const take = async (choice: PinChoice) => {
    if (taken[choice.url]) return;
    setTaken((t) => ({ ...t, [choice.url]: "pulling" }));
    const result = await change(null, () => api.take(cardId, choice));
    if (result) onPlan(result.plan);
    setTaken(({ [choice.url]: _, ...rest }) => (result ? { ...rest, [choice.url]: "done" } : rest));
  };

  const remove = async (picture: Picture) => {
    const result = await change(null, () => api.deletePicture(cardId, picture.id));
    if (result) onPlan(result.plan);
  };

  return (
    <div className="pictures" data-over={over || undefined}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (e.dataTransfer.files.length) return void upload(e.dataTransfer.files);
        const dropped = e.dataTransfer.getData("text/uri-list").split("\n")[0];
        if (mood && dropped) setLink(dropped);
      }}
      onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void upload(e.clipboardData.files); } }}>
      <form className="pictures-bar" onSubmit={(e) => { e.preventDefault(); void pull(); }}>
        {mood && <input type="url" value={link} disabled={Boolean(busy)} placeholder="Paste a pin, a Pinterest board or any page" aria-label="Link to a picture" onChange={(e) => setLink(e.target.value)} />}
        {mood && link && <button className="button primary" type="submit" disabled={Boolean(busy)}>Pull in</button>}
        <input ref={picker} type="file" accept="image/*,.heic,.heif" multiple hidden data-testid={`${section}-input`}
          onChange={(e) => { void upload([...e.target.files!]); e.target.value = ""; }} />
        <button type="button" className="button" disabled={Boolean(busy)} onClick={() => picker.current!.click()}><Icon name="image" size={16} />Add photos</button>
        {busy && <span className="pictures-busy" role="status">{busy}</span>}
      </form>

      <AnimatePresence initial={false}>
        {choices && (
          <motion.section className="choices" aria-label="Pins on this board" initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }}>
            <header><h4>Latest {choices.length} pins. Choose the ones to keep.</h4><button className="text-button" onClick={() => setChoices(null)}>Done</button></header>
            <ul>
              {choices.map((c) => (
                <li key={c.url}><button disabled={Boolean(taken[c.url])} data-state={taken[c.url]} onClick={() => void take(c)}>
                  <img src={c.image.replace("/736x/", "/236x/")} alt={c.title || "Untitled pin"} loading="lazy" referrerPolicy="no-referrer" /><span>{taken[c.url] === "done" ? "Added" : taken[c.url] ? "Copying" : "Keep"}</span>
                </button></li>
              ))}
            </ul>
          </motion.section>
        )}
      </AnimatePresence>

      {pictures.length + posted.length === 0 && !choices && (
        <p className="pictures-empty">{mood ? "Colours, textures, rooms you wish were yours." : "Sketches, renders, photos of the space as it is now."}</p>
      )}
      {mood && all.length > 1 && (
        <div className="mood-tools">
          <div role="group" aria-label="Show only">
            {REACTIONS.map((r) => (
              <button key={r} type="button" className="chip" aria-pressed={filter === r} aria-label={`Only ${r}, ${marked(r)}`} disabled={!marked(r)} onClick={() => setOnly(filter === r ? null : r)}>
                <Icon name={r} size={17} filled={filter === r} /><span className="chip-count">{marked(r)}</span>
              </button>
            ))}
          </div>
          <Segmented<Order> label="Sort pictures" value={order} onChange={setOrder} options={[{ value: "newest", label: "Newest" }, { value: "reactions", label: "By reaction" }]} />
        </div>
      )}
      <div className="wall">
        <AnimatePresence initial={false}>
          {pictures.map((p) => (
            <motion.figure key={p.id} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }}>
              <button className="wall-open" aria-label={`View ${p.title || "picture"} full size`} onClick={() => onZoom({ ...p, onRemove: () => void remove(p) })}>
                <motion.img layoutId={p.key} src={mediaUrl(p)} width={p.width || undefined} height={p.height || undefined} alt={p.title} loading="lazy" />
              </button>
              <button className="wall-remove" aria-label={`Remove ${p.title || "picture"}`} onClick={() => void remove(p)}><Icon name="close" size={14} /></button>
              {mood && (
                <figcaption>
                  <Responses compact item={p} label={p.title || "picture"} path={`${cardId}/pictures/${p.id}`} render={(text) => <Linked text={text} />}
                    save={(next, request) => void edit((plan) => ({ ...plan, mood: plan.mood.map((x) => (x.id === p.id ? next(x) : x)) }), request)} />
                </figcaption>
              )}
            </motion.figure>
          ))}
        </AnimatePresence>
        {posted.map((image) => (
          <figure key={image.key}>
            <button className="wall-open" aria-label="View picture from the thread full size" onClick={() => onZoom(image)}>
              <motion.img layoutId={image.key} src={mediaUrl(image)} width={image.width} height={image.height} alt="" loading="lazy" />
            </button>
          </figure>
        ))}
      </div>
    </div>
  );
}
