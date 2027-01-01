import { useEffect, useRef, useState } from "react";
import { LIMITS } from "../shared/types";
import { myName, setMyName } from "./me";

export function Settings({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState(myName);
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current!.showModal(); }, []);
  // Closing the element first hands focus back to whatever opened it.
  const close = () => { box.current!.close(); };
  return (
    <dialog ref={box} className="settings" aria-labelledby="settings-title" onClose={onClose} onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); setMyName(name); close(); }}>
        <h2 id="settings-title">Settings</h2>
        <label><span>My name</span>
          <input autoFocus value={name} maxLength={LIMITS.author} autoComplete="given-name" placeholder="Someone" onChange={(e) => setName(e.target.value)} />
        </label>
        <p>Shown on comments, reactions and moves made from this device. Anything already posted keeps the name it had.</p>
        <div><button className="button" type="button" onClick={close}>Cancel</button><button className="button primary" type="submit">Save</button></div>
      </form>
    </dialog>
  );
}
