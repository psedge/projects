import { useEffect, useRef, useState } from "react";
import { LIMITS, NOBODY, type Version } from "../shared/types";
import { Icon } from "./parts";
import { ago, fullDate } from "./util";

/** Saved designs. Opening one carries on from it, and the saved copy stays as it was. */
export function Versions({ versions, base, current, onSave, onOpen, onDelete, onClose }: {
  versions: Version[]; /** What the design on screen came from. */ base?: string; /** The version it matches exactly. */ current?: string;
  onSave: (name: string) => Promise<boolean>; onOpen: (version: Version) => void; onDelete: (version: Version) => void; onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node) && !(e.target as Element).closest?.("[data-versions-button]")) onClose();
    };
    addEventListener("pointerdown", outside);
    return () => removeEventListener("pointerdown", outside);
  }, [onClose]);
  const nameOf = (id?: string) => versions.find((v) => v.id === id)?.name;
  const from = nameOf(base);
  return (
    <div ref={box} className="versions" role="dialog" aria-label="Versions" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim() || busy) return;
        setBusy(true);
        if (await onSave(name.trim())) setName("");
        setBusy(false);
      }}>
        <input autoFocus value={name} maxLength={LIMITS.versionName} placeholder="Name this design" aria-label="Version name" onChange={(e) => setName(e.target.value)} />
        <button className="button" type="submit" disabled={!name.trim() || busy}>Save</button>
      </form>
      {from && !current && <p>Changed since {from}</p>}
      <ul>
        {versions.toReversed().map((v) => (
          <li key={v.id} data-current={v.id === current || undefined}>
            <button type="button" className="version-open" aria-label={`Open ${v.name}`} aria-current={v.id === current || undefined} disabled={v.id === current} onClick={() => onOpen(v)}>
              <strong>{v.name}</strong>
              <span title={fullDate(v.at)}>{[v.id === current && "On screen", nameOf(v.from) && `from ${nameOf(v.from)}`, v.author !== NOBODY && v.author, ago(v.at)].filter(Boolean).join(", ")}</span>
            </button>
            <button type="button" className={sure === v.id ? "text-button danger" : "text-button"} aria-label={sure === v.id ? `Delete ${v.name} for good` : `Delete ${v.name}`} onBlur={() => setSure(null)}
              onClick={() => { if (sure !== v.id) return setSure(v.id); setSure(null); onDelete(v); }}>{sure === v.id ? "Delete for good" : <Icon name="close" size={14} />}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
