import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import type { Room } from "../shared/types";
import { api } from "./api";
import { Measurements } from "./Measurements";
import { Icon } from "./parts";
import type { useBoard } from "./useBoard";

/** The layout every project in a room starts from. */
export function RoomLayout({ room, change, onClose }: { room: Room; change: ReturnType<typeof useBoard>["change"]; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current!.showModal();
    return () => document.querySelector<HTMLElement>("[data-rooms-button]")?.focus({ preventScroll: true });
  }, []);
  return (
    <motion.dialog ref={box} className="detail room-layout" data-wide aria-label={`${room.name} layout`}
      onCancel={(e) => { e.preventDefault(); onClose(); }} onClose={onClose} onPointerDown={(e) => { if (e.target === e.currentTarget && e.clientX < e.currentTarget.getBoundingClientRect().left) onClose(); }}
      initial={{ x: 56, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 56, opacity: 0, transition: { duration: 0.18 } }} transition={{ duration: 0.42, ease: [0.2, 0.8, 0.2, 1] }}>
      <header className="detail-head" data-paint={room.paint}>
        <span className="detail-key"><i className="swatch" />Room layout</span>
        <button className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        <h2 className="detail-title">{room.name}</h2>
      </header>
      <div className="detail-body">
        <p className="layout-note">Projects in this room start from this layout. Once a project changes something, it keeps its own copy.</p>
        <Measurements id={`room:${room.id}`} own={room.space ?? null} save={(space) => change(null, () => api.saveRoomSpace(room.id, space))} />
      </div>
    </motion.dialog>
  );
}
