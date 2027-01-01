import type { LinkPreview, Picture, PinChoice } from "../shared/types";
import { imageSize, readLimited, storeImage } from "./media";

const HTML_LIMIT = 1024 * 1024;
const IMAGE_LIMIT = 5 * 1024 * 1024;
const TIMEOUT_MS = 7000;
const MAX_REDIRECTS = 5;

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", pound: "£", euro: "€", copy: "©",
  times: "×", deg: "°", reg: "®", trade: "™",
};

/** HTMLRewriter hands back raw source text, so entities have to be decoded here. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return NAMED[name.toLowerCase()] ?? whole;
    const code = name[1]?.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const clean = (text: string | undefined, max: number) => {
  const out = decodeEntities(text ?? "").replace(/\s+/g, " ").trim();
  return out.length > max ? `${out.slice(0, max - 1).trimEnd()}…` : out;
};

/** Public web addresses only: no IP literals, local names or odd ports. */
export function isPublicUrl(url: URL): boolean {
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password || url.port) return false;
  const host = url.hostname.replace(/\.$/, "");
  if (host.startsWith("[") || /^[\d.]+$/.test(host) || !host.includes(".")) return false;
  return !/\.(local|localhost|internal|lan|home|arpa)$/.test(host);
}

interface Options {
  signal: AbortSignal;
  allowPrivate: boolean;
  ownHost: string;
}

async function safeFetch(start: string, accept: string, options: Options): Promise<{ response: Response; url: string }> {
  let url = new URL(start);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.host === options.ownHost) throw new Error("Refusing to fetch this board");
    if (!options.allowPrivate && !isPublicUrl(url)) throw new Error("Not a public address");
    const response = await fetch(url.href, {
      redirect: "manual",
      signal: options.signal,
      headers: {
        accept,
        "accept-language": "en-GB,en;q=0.8",
        "user-agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)",
      },
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    return { response, url: url.href };
  }
  throw new Error("Too many redirects");
}

/** Reads only as far as </head>, since shop pages can run to megabytes. */
async function readHead(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let html = "";
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    const from = Math.max(0, html.length - 8);
    html += decoder.decode(value, { stream: true });
    if (size > HTML_LIMIT || html.slice(from).toLowerCase().includes("</head")) break;
  }
  await reader.cancel().catch(() => {});
  return html;
}

export async function parseMeta(html: string) {
  const meta: Record<string, string> = {};
  let title = "";
  await new HTMLRewriter()
    .on("meta", {
      element(el) {
        const name = (el.getAttribute("property") ?? el.getAttribute("name") ?? el.getAttribute("itemprop"))?.toLowerCase();
        const content = el.getAttribute("content");
        if (name && content && !(name in meta)) meta[name] = content;
      },
    })
    .on("head > title", { text(t) { title += t.text; } })
    .transform(new Response(html))
    .arrayBuffer();

  const amount = meta["product:price:amount"] ?? meta["og:price:amount"] ?? "";
  const currency = meta["product:price:currency"] ?? meta["og:price:currency"] ?? "";
  return {
    title: clean(meta["og:title"] ?? meta["twitter:title"] ?? title, 200),
    description: clean(meta["og:description"] ?? meta["twitter:description"] ?? meta["description"], 320),
    site: clean(meta["og:site_name"], 60),
    image: decodeEntities(
      meta["og:image:secure_url"] ?? meta["og:image"] ?? meta["og:image:url"] ?? meta["twitter:image"] ?? meta["twitter:image:src"] ?? "",
    ),
    price: formatPrice(clean(amount, 20), clean(currency, 3)),
  };
}

function formatPrice(amount: string, currency: string): string {
  const value = Number(amount.replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
  if (!amount || !Number.isFinite(value)) return "";
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
  } catch {
    return `${amount} ${currency}`.trim();
  }
}

/**
 * Captures a link as it looks right now, copying its picture into our own
 * bucket. Never throws: an unreadable site still yields a plain link card.
 */
export async function capturePreview(
  bucket: R2Bucket, cardId: string, link: string, config: { allowPrivate: boolean; ownHost: string },
): Promise<LinkPreview> {
  const host = new URL(link).hostname.replace(/^www\./, "");
  const preview: LinkPreview = {
    url: link, site: host, title: "", description: "", price: "", image: null,
    capturedAt: new Date().toISOString(), captured: false,
  };
  const options: Options = { ...config, signal: AbortSignal.timeout(TIMEOUT_MS) };

  try {
    const { response, url } = await safeFetch(link, "text/html,application/xhtml+xml,image/*;q=0.8", options);
    if (!response.ok) {
      await response.body?.cancel();
      return preview;
    }

    if (response.headers.get("content-type")?.startsWith("image/")) {
      const bytes = await readLimited(response.body, IMAGE_LIMIT);
      preview.image = bytes && (await storeImage(bucket, cardId, bytes));
      preview.title = decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
      preview.captured = preview.image !== null;
      return preview;
    }

    const meta = await parseMeta(await readHead(response));
    preview.title = meta.title;
    preview.description = meta.description;
    preview.price = meta.price;
    if (meta.site) preview.site = meta.site;
    preview.captured = Boolean(meta.title);

    if (meta.image) {
      const picture = await safeFetch(new URL(meta.image, url).href, "image/avif,image/webp,image/*", options);
      const bytes = picture.response.ok ? await readLimited(picture.response.body, IMAGE_LIMIT) : null;
      if (bytes) preview.image = await storeImage(bucket, cardId, bytes);
    }
  } catch (error) {
    // Keep whatever was captured before the failure.
    console.warn("Preview incomplete", host, error instanceof Error ? error.message : error);
  }
  return preview;
}

/** The feed address for a Pinterest board or profile, or null if the link is something else. */
export function pinterestFeed(link: string): string | null {
  const url = new URL(link);
  if (!/^([a-z]{2,3}\.)?pinterest\.([a-z]{2,3}|com?\.[a-z]{2})$/.test(url.hostname)) return null;
  const [user, board] = url.pathname.split("/").filter(Boolean);
  if (!user || ["pin", "ideas", "search", "today", "explore"].includes(user)) return null;
  const isProfile = !board || board.startsWith("_");
  return `https://www.pinterest.com/${user}/${isProfile ? "feed" : board}.rss`;
}

export function parsePinFeed(xml: string): PinChoice[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item = ""]) => {
    const url = item.match(/<link>\s*(https:\/\/[^<\s]+)/)?.[1];
    const image = item.match(/https:\/\/i\.pinimg\.com\/[\w./-]+/)?.[0];
    if (!url || !image) return [];
    const title = clean(decodeEntities(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? ""), 120);
    // The feed lists thumbnails. The same picture is kept at 736 pixels wide.
    return [{ url: decodeEntities(url), image: image.replace(/\/\d+x\d*\//, "/736x/"), title }];
  });
}

type Pulled = { picture: Picture } | { choices: PinChoice[] } | { problem: string };

/** Copies the picture behind a link, or lists what there is to choose from if the link is a board. */
export async function pullPicture(
  bucket: R2Bucket, cardId: string, link: string, known: { image: string; title: string } | null,
  config: { allowPrivate: boolean; ownHost: string },
): Promise<Pulled> {
  const options: Options = { ...config, signal: AbortSignal.timeout(TIMEOUT_MS) };
  try {
    let image = known?.image ?? "";
    let title = known?.title ?? "";
    let bytes: Uint8Array | null = null;
    if (!image) {
      let feed = pinterestFeed(link);
      if (!feed) {
        const { response, url } = await safeFetch(link, "text/html,application/xhtml+xml,image/*;q=0.8", options);
        feed = pinterestFeed(url); // A pin.it short link can lead to a board.
        if (feed) await response.body?.cancel();
        else if (!response.ok) {
          await response.body?.cancel();
          return { problem: "That site would not let us read the page. Save the picture and add it here instead." };
        } else if (response.headers.get("content-type")?.startsWith("image/")) {
          bytes = await readLimited(response.body, IMAGE_LIMIT);
        } else {
          const meta = await parseMeta(await readHead(response));
          title = meta.title;
          if (!meta.image) return { problem: "There is no main picture on that page. Save the one you like and add it here instead." };
          image = new URL(meta.image, url).href;
        }
      }
      if (feed) {
        const { response } = await safeFetch(feed, "application/rss+xml,text/xml", options);
        const xml = response.ok ? await readLimited(response.body, HTML_LIMIT) : null;
        const choices = xml ? parsePinFeed(new TextDecoder().decode(xml)) : [];
        return choices.length ? { choices } : { problem: "No pins found. The board may be secret or empty." };
      }
    }
    if (image) {
      const { response } = await safeFetch(image, "image/avif,image/webp,image/*", options);
      bytes = response.ok ? await readLimited(response.body, IMAGE_LIMIT) : null;
    }
    const key = bytes && (await storeImage(bucket, cardId, bytes));
    if (!key) return { problem: "That picture could not be copied. It may be too large or an unusual format." };
    return { picture: { id: crypto.randomUUID(), key, ...imageSize(bytes!), title, source: link } };
  } catch (error) {
    console.warn("Pull failed", error instanceof Error ? error.message : error);
    return { problem: "Could not reach that link." };
  }
}
