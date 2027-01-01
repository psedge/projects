import { useEffect, useRef } from "react";
import type { LiveEvent } from "../shared/types";

/** Names this page, so it can ignore news of its own changes. */
export const CLIENT = crypto.randomUUID();

const PING_MS = 30_000;
const PONG_MS = 6_000;
const LONGEST_WAIT_MS = 30_000;
/** While connected, still look now and then, in case a message was lost. */
const BACKUP_MS = 60_000;
const VERSION_MS = 5 * 60_000;

/** `null` means "you may have missed something, so check everything". */
type Listener = (event: LiveEvent | null) => void;
const listeners = new Set<Listener>();
const reconnected = new Set<() => void>();

let socket: WebSocket | null = null;
let open = false;
let connectedBefore = false;
let failures = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
let ping: ReturnType<typeof setInterval> | undefined;
let pong: ReturnType<typeof setTimeout> | undefined;

function connect() {
  clearTimeout(retry);
  const mine = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/live`);
  socket = mine;
  mine.onopen = () => {
    if (socket !== mine) return;
    open = true;
    failures = 0;
    ping = setInterval(check, PING_MS);
    listeners.forEach((l) => l(null)); // Catch up on whatever happened while away.
    if (connectedBefore) reconnected.forEach((l) => l());
    connectedBefore = true;
  };
  mine.onmessage = ({ data }) => {
    clearTimeout(pong);
    if (data === "pong") return;
    const event = JSON.parse(data as string) as LiveEvent;
    if (event.from !== CLIENT) listeners.forEach((l) => l(event));
  };
  mine.onclose = () => { if (socket === mine) lost(); };
}

/** Tries again after about 1, 2, 4, 8… seconds, unevenly, so devices don't all return at once. */
function lost() {
  const old = socket;
  socket = null;
  open = false;
  clearInterval(ping);
  clearTimeout(pong);
  old?.close();
  const wait = Math.min(LONGEST_WAIT_MS, 1000 * 2 ** failures++);
  clearTimeout(retry);
  retry = setTimeout(connect, wait * (0.5 + Math.random() / 2));
}

/** A connection can die without closing, when a laptop sleeps or Wi-Fi changes. */
function check() {
  if (!open) return;
  clearTimeout(pong);
  socket!.send("ping");
  pong = setTimeout(lost, PONG_MS);
}

const wake = () => {
  if (document.visibilityState !== "visible") return;
  if (open) check();
  else if (socket?.readyState !== WebSocket.CONNECTING) { failures = 0; connect(); }
};

export function startLive() {
  connect();
  addEventListener("online", wake);
  addEventListener("offline", () => { if (socket) lost(); });
  document.addEventListener("visibilitychange", wake);
}

/**
 * Calls `pull` when a change that `matters` arrives, when the page is looked at
 * again, and on a timer: slowly while connected, every `offlineMs` while not.
 * `pull` returns false when it could not use what it found, and is tried again.
 */
export function useLive(matters: (event: LiveEvent) => boolean, pull: () => Promise<boolean>, offlineMs: number) {
  const now = useRef({ matters, pull });
  now.current = { matters, pull };
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const plan = (ms: number) => { clearTimeout(timer); if (!stopped) timer = setTimeout(run, ms); };
    const run = async () => {
      const visible = document.visibilityState === "visible";
      const used = !visible || (await now.current.pull());
      plan(used ? (open ? BACKUP_MS : offlineMs) : 1000);
    };
    const hear: Listener = (event) => { if (!event || now.current.matters(event)) void run(); };
    const seen = () => { if (document.visibilityState === "visible") void run(); };
    plan(offlineMs);
    listeners.add(hear);
    document.addEventListener("visibilitychange", seen);
    return () => {
      stopped = true;
      clearTimeout(timer);
      listeners.delete(hear);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [offlineMs]);
}

const assets = (html: string) => [...html.matchAll(/\/assets\/[\w.-]+/g)].map(([a]) => a).sort().join();
const loaded = assets(document.documentElement.outerHTML.split("</head>")[0]!);

/** Looks for a new version on reconnecting, on coming back to the page, and every few minutes. A deploy may not drop the connection. */
export function onNewVersion(tell: () => void): () => void {
  let later: ReturnType<typeof setTimeout>;
  const look = async () => {
    if (document.visibilityState !== "visible") return;
    const html = await fetch("/", { cache: "no-store" }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
    const live = assets(html);
    if (!live || !loaded || live === loaded) return;
    // During a deploy the page can arrive before its files do. Wait for them, or a reload would come up blank.
    const files = html.match(/\/assets\/[^"]+/g) ?? [];
    const ready = await Promise.all(files.map((f) => fetch(f).then((r) => r.ok, () => false)));
    if (ready.every(Boolean)) return tell();
    clearTimeout(later);
    later = setTimeout(look, 4000);
  };
  const back = () => {
    void look();
    clearTimeout(later);
    later = setTimeout(look, 30_000); // The new version can take a moment to reach every server.
  };
  reconnected.add(back);
  document.addEventListener("visibilitychange", look);
  const timer = setInterval(look, VERSION_MS);
  return () => {
    reconnected.delete(back);
    document.removeEventListener("visibilitychange", look);
    clearInterval(timer);
    clearTimeout(later);
  };
}
