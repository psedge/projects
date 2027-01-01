import { animate, motionValue, type MotionValue } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Status } from "../shared/types";

export interface Target {
  status: Status;
  index: number;
}

export interface Drag {
  id: string;
  width: number;
  height: number;
  target: Target;
  x: MotionValue<number>;
  y: MotionValue<number>;
  tilt: MotionValue<number>;
  lift: MotionValue<number>;
}

const MOUSE_SLOP = 5;
const TOUCH_SLOP = 9;
const LONG_PRESS_MS = 230;
const EDGE = 56;
const SETTLE = { type: "spring", stiffness: 380, damping: 38 } as const;

/**
 * Card dragging. Positions are read with offsetTop, which ignores transforms,
 * so cards that are still gliding out of the way cannot make the target flicker.
 *
 * Expects [data-board] around [data-column] lists holding [data-card] items,
 * with [data-slot] marking where the dragged card will land.
 */
export function useDrag(onDrop: (id: string, target: Target) => void, onActive: (active: boolean) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef<Drag | null>(null);
  const stop = useRef<((cancel: boolean) => void) | null>(null);
  const callbacks = useRef({ onDrop, onActive });
  callbacks.current = { onDrop, onActive };

  const block = useRef((e: TouchEvent) => { if (live.current && e.cancelable) e.preventDefault(); }).current;

  // Must be registered before a touch starts, or the browser scrolls anyway.
  useEffect(() => {
    document.addEventListener("touchmove", block, { passive: false });
    return () => {
      document.removeEventListener("touchmove", block);
      stop.current?.(true);
    };
  }, []);

  const start = useCallback((event: React.PointerEvent<HTMLElement>, id: string, from: Target) => {
    if (event.button !== 0 || !event.isPrimary || live.current) return;
    const element = event.currentTarget;
    const touch = event.pointerType !== "mouse";
    // Lifting a card takes its element off the page. Touch events keep going to
    // that detached element and never reach the document, so listen on it too.
    if (touch) element.addEventListener("touchmove", block, { passive: false });
    const noMenu = (e: Event) => e.preventDefault();
    if (touch) element.addEventListener("contextmenu", noMenu);
    const origin = { x: event.clientX, y: event.clientY };
    const pointer = { ...origin };
    let grab = { x: 0, y: 0 };
    let frame = 0;
    let lastX = origin.x;

    const locate = () => {
      const current = live.current!;
      const middleX = pointer.x - grab.x + current.width / 2;
      const middleY = pointer.y - grab.y + current.height / 2;
      const lists = [...document.querySelectorAll<HTMLElement>("[data-column]")];
      let list = lists[0];
      let nearest = Infinity;
      for (const candidate of lists) {
        const box = candidate.getBoundingClientRect();
        const distance = Math.abs(box.left + box.width / 2 - middleX);
        if (distance < nearest) [nearest, list] = [distance, candidate];
      }
      if (!list) return;
      const y = middleY - list.getBoundingClientRect().top + list.scrollTop;
      const cards = [...list.querySelectorAll<HTMLElement>("[data-card]")];
      const slot = list.querySelector<HTMLElement>("[data-slot]");
      let index = 0;
      for (const card of cards) {
        // Measured this way, the threshold is the same before and after the swap.
        const half = current.height / 2;
        const shift = slot && slot.offsetTop < card.offsetTop ? -half : half;
        if (card.offsetTop + card.offsetHeight / 2 + shift < y) index++;
      }
      const status = list.dataset.column as Status;
      if (status !== current.target.status || index !== current.target.index) {
        live.current = { ...current, target: { status, index } };
        setDrag(live.current);
      }
    };

    const loop = () => {
      const current = live.current;
      if (!current) return;
      const speed = pointer.x - lastX;
      lastX = pointer.x;
      const tilt = Math.max(-1.5, Math.min(1.5, speed * 0.15));
      current.tilt.set(current.tilt.get() + (tilt - current.tilt.get()) * 0.16);

      const push = (at: number, low: number, high: number) =>
        at < low + EDGE ? -Math.min(1, (low + EDGE - at) / EDGE) : at > high - EDGE ? Math.min(1, (at - high + EDGE) / EDGE) : 0;
      const board = document.querySelector<HTMLElement>("[data-board]");
      const list = document.querySelector<HTMLElement>(`[data-column="${current.target.status}"]`);
      if (board) board.scrollLeft += push(pointer.x, 0, innerWidth) * 14;
      if (list) {
        const box = list.getBoundingClientRect();
        list.scrollTop += push(pointer.y, box.top, box.bottom) * 11;
      }
      locate();
      frame = requestAnimationFrame(loop);
    };

    const lift = () => {
      clearTimeout(timer);
      const box = element.getBoundingClientRect();
      grab = { x: origin.x - box.left, y: origin.y - box.top };
      live.current = {
        id, width: element.offsetWidth, height: element.offsetHeight, target: from,
        x: motionValue(pointer.x - grab.x), y: motionValue(pointer.y - grab.y), tilt: motionValue(0), lift: motionValue(0),
      };
      animate(live.current.lift, 1, SETTLE);
      document.documentElement.classList.add("dragging");
      getSelection()?.removeAllRanges();
      if (touch) navigator.vibrate?.(8);
      callbacks.current.onActive(true);
      setDrag(live.current);
      frame = requestAnimationFrame(loop);
    };

    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      pointer.x = e.clientX;
      pointer.y = e.clientY;
      if (live.current) {
        live.current.x.set(pointer.x - grab.x);
        live.current.y.set(pointer.y - grab.y);
        return;
      }
      const distance = Math.hypot(pointer.x - origin.x, pointer.y - origin.y);
      if (touch ? distance > TOUCH_SLOP : distance > MOUSE_SLOP) touch ? finish(true) : lift();
    };

    const finish = (cancel: boolean) => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", abort);
      removeEventListener("keydown", key, true);
      element.removeEventListener("touchmove", block);
      element.removeEventListener("contextmenu", noMenu);
      stop.current = null;
      const current = live.current;
      if (!current) return;

      // The click that follows a drag must not open the card.
      const swallow = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };
      addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener("click", swallow, true), 50);

      const target = cancel ? from : current.target;
      live.current = { ...current, target };
      setDrag(live.current);

      const settle = () => {
        const slot = document.querySelector<HTMLElement>("[data-slot]");
        const done = () => {
          document.documentElement.classList.remove("dragging");
          live.current = null;
          setDrag(null);
          callbacks.current.onActive(false);
          if (!cancel) callbacks.current.onDrop(id, target);
        };
        if (!slot) return done();
        const box = slot.getBoundingClientRect();
        const quick = matchMedia("(prefers-reduced-motion: reduce)").matches ? { duration: 0 } : SETTLE;
        void Promise.all([
          animate(current.x, box.left, quick),
          animate(current.y, box.top, quick),
          animate(current.tilt, 0, quick),
          animate(current.lift, 0, quick),
        ]).then(done);
      };
      // Wait for the slot to be drawn in its final place.
      requestAnimationFrame(() => requestAnimationFrame(settle));
    };

    const up = (e: PointerEvent) => { if (e.pointerId === event.pointerId) finish(false); };
    const abort = (e: PointerEvent) => { if (e.pointerId === event.pointerId) finish(true); };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !live.current) return;
      e.stopPropagation();
      finish(true);
    };
    const timer = touch ? setTimeout(lift, LONG_PRESS_MS) : undefined;
    stop.current = finish;
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", abort);
    addEventListener("keydown", key, true);
  }, []);

  return { drag, start };
}
