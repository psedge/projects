import { useCallback, useEffect, useRef, useState } from "react";
import type { Board, Card, Status } from "../shared/types";
import { api } from "./api";

const POLL_MS = 20_000;

/**
 * Holds the board. Changes show at once, then go to the server one at a time.
 * The server's copy replaces ours only when nothing else is waiting, so a slow
 * reply never undoes something you did since.
 */
export function useBoard(onError: (message: string) => void) {
  const [board, setBoard] = useState<Board | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const pending = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const paused = useRef(false);
  const report = useRef(onError);
  report.current = onError;

  const refresh = useCallback(async () => {
    if (pending.current || paused.current) return;
    try {
      const next = await api.board();
      if (next && !pending.current && !paused.current) setBoard(next);
      setFailed(null);
    } catch (error) {
      setFailed((error as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const tick = () => { if (document.visibilityState === "visible") void refresh(); };
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh]);

  /** Applies a change locally, then runs the request. Resolves to null if it failed. */
  const change = useCallback(async <T extends { board: Board }>(
    optimistic: ((board: Board) => Board) | null, request: () => Promise<T>,
  ): Promise<T | null> => {
    pending.current++;
    if (optimistic) setBoard((b) => b && optimistic(b));
    const run = queue.current.then(request);
    queue.current = run.catch(() => {});
    try {
      const result = await run;
      if (--pending.current === 0) setBoard(result.board);
      return result;
    } catch (error) {
      pending.current--;
      report.current((error as Error).message);
      // Our guess was wrong, so fetch the truth.
      const truth = await fetch("/api/board").then((r) => (r.ok ? (r.json() as Promise<Board>) : null)).catch(() => null);
      if (truth && pending.current === 0) setBoard(truth);
      return null;
    }
  }, []);

  return { board, failed, refresh, change, paused };
}

export const patchLocal = (id: string, patch: Partial<Card>) => (board: Board): Board => ({
  ...board,
  cards: board.cards.map((c) => (c.id === id ? { ...c, ...patch } : c)),
});

export const moveLocal = (id: string, status: Status, beforeId: string | null) => (board: Board): Board => {
  const card = board.cards.find((c) => c.id === id);
  if (!card) return board;
  const column = board.cards.filter((c) => c.status === status && c.id !== id).sort((a, b) => a.order - b.order);
  const at = beforeId ? column.findIndex((c) => c.id === beforeId) : -1;
  const changed = card.status !== status;
  column.splice(at < 0 ? column.length : at, 0, {
    ...card, status,
    statusAt: changed ? new Date().toISOString() : card.statusAt,
    blockedReason: status === "blocked" ? card.blockedReason : "",
  });
  const placed = new Map(column.map((c, order) => [c.id, { ...c, order }]));
  return { ...board, cards: board.cards.map((c) => placed.get(c.id) ?? c) };
};
