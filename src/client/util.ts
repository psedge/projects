import { useEffect, useState } from "react";
import type { Image } from "../shared/types";

const MAX_EDGE = 2200;

export interface Draft {
  id: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
}

/**
 * Shrinks a picture before upload. Redrawing it also drops the location data
 * phones put in photos, and turns HEIC into something every browser can show.
 */
export async function prepareImage(file: File): Promise<Draft> {
  const url = URL.createObjectURL(file);
  try {
    const img = document.createElement("img");
    img.src = url;
    await img.decode();
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    let blob: Blob = file;
    if (file.type !== "image/gif") {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d")!.drawImage(img, 0, 0, width, height);
      blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), "image/webp", 0.86));
    }
    return { id: crypto.randomUUID(), blob, url: URL.createObjectURL(blob), width, height };
  } catch {
    throw new Error(`${file.name || "That file"} is not an image this browser can open.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const mediaUrl = (image: Image | string) => `/${typeof image === "string" ? image : image.key}`;

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60],
];
const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function ago(iso: string): string {
  const seconds = (Date.now() - Date.parse(iso)) / 1000;
  for (const [unit, size] of UNITS) if (seconds >= size) return relative.format(-Math.floor(seconds / size), unit);
  return "just now";
}

export const fullDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export const days = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86400_000);

export function useStored(key: string, initial: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? initial);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}

export const isTyping = () => {
  const el = document.activeElement;
  return el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
};
