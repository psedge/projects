import { mediaPrefix } from "./store";

const TYPES: Record<string, string> = {
  jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", avif: "image/avif",
};

/** Identifies an image by its bytes. SVG is refused on purpose: it can carry scripts. */
export function sniffImage(bytes: Uint8Array): string | null {
  const text = String.fromCharCode(...bytes.subarray(0, 16));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "png";
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "webp";
  if (text.slice(4, 12) === "ftypavif") return "avif";
  return null;
}

/** Reads the size from a PNG or JPEG header. Zeros mean unknown, which is fine: it only steadies the layout. */
export function imageSize(b: Uint8Array): { width: number; height: number } {
  const u16 = (at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
  const kind = sniffImage(b);
  if (kind === "png") return { width: u16(18), height: u16(22) };
  if (kind === "jpg") {
    for (let at = 2; at + 9 < b.length && b[at] === 0xff; at += 2 + u16(at + 2)) {
      const marker = b[at + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { width: u16(at + 7), height: u16(at + 5) };
      }
    }
  }
  return { width: 0, height: 0 };
}

/** Reads a body, giving up (null) as soon as it passes the limit. */
export async function readLimited(
  body: ReadableStream<Uint8Array> | null, limit: number,
): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

/** Stores an image and returns its key, or null if the bytes are not a supported image. */
export async function storeImage(bucket: R2Bucket, cardId: string, bytes: Uint8Array): Promise<string | null> {
  const ext = sniffImage(bytes);
  if (!ext) return null;
  const key = `${mediaPrefix(cardId)}${crypto.randomUUID()}.${ext}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: TYPES[ext]! } });
  return key;
}

export async function serveMedia(bucket: R2Bucket, key: string): Promise<Response> {
  if (!/^media\/\d+\/[0-9a-f-]{36}\.(jpg|png|gif|webp|avif)$/.test(key)) {
    return new Response("Not found", { status: 404 });
  }
  const object = await bucket.get(key);
  if (!object) return new Response("Not found", { status: 404 });
  return new Response(object.body, {
    headers: {
      "content-type": TYPES[key.split(".").pop()!]!,
      "cache-control": "private, max-age=31536000, immutable",
      etag: object.httpEtag,
    },
  });
}
