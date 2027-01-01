import { motion } from "motion/react";
import { useEffect, useRef } from "react";
import type { Image } from "../shared/types";
import { Icon } from "./parts";
import { mediaUrl } from "./util";

export type Zoomed = Image & { title?: string; source?: string; onRemove?: () => void };

export function Lightbox({ image, onClose }: { image: Zoomed; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const stops = () => [...box.current!.querySelectorAll<HTMLElement>("button, a")];
    stops()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close.current(); }
      if (e.key === "Tab") {
        e.preventDefault();
        const all = stops();
        all[(all.indexOf(document.activeElement as HTMLElement) + 1) % all.length]?.focus();
      }
    };
    addEventListener("keydown", key, true);
    return () => { removeEventListener("keydown", key, true); back?.focus({ preventScroll: true }); };
  }, []);
  return (
    <motion.div ref={box} className="lightbox" role="dialog" aria-modal="true" aria-label={image.title || "Picture"} onClick={onClose}
      initial={{ backgroundColor: "rgba(12,16,15,0)" }} animate={{ backgroundColor: "rgba(12,16,15,.9)" }} exit={{ backgroundColor: "rgba(12,16,15,0)" }}>
      <motion.img layoutId={image.key} src={mediaUrl(image)} width={image.width || undefined} height={image.height || undefined} alt={image.title || "Full size"} />
      <button className="icon-button" aria-label="Close"><Icon name="close" /></button>
      {(image.source || image.onRemove) && (
        <p onClick={(e) => e.stopPropagation()}>
          {image.title && <span>{image.title}</span>}
          {image.source && <a href={image.source} target="_blank" rel="noreferrer noopener">{new URL(image.source).hostname.replace(/^www\./, "")}<Icon name="arrow" size={13} /></a>}
          {image.onRemove && <button onClick={() => { image.onRemove!(); onClose(); }}>Remove</button>}
        </p>
      )}
    </motion.div>
  );
}
