/** Parses an address into its bits, or null if it is not a valid IPv4 or IPv6 address. */
function parseIp(input: string): { bits: 32 | 128; value: bigint } | null {
  let ip = input.trim().toLowerCase();
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) ip = mapped[1]!;

  if (/^\d+\.\d+\.\d+\.\d+$/.test(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.some((p) => p > 255)) return null;
    return { bits: 32, value: parts.reduce((v, p) => (v << 8n) | BigInt(p), 0n) };
  }

  if (!ip.includes(":")) return null;
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const groups = (s: string | undefined) => (s ? s.split(":") : []);
  const head = groups(halves[0]);
  const tail = groups(halves[1]);
  const gap = 8 - head.length - tail.length;
  if (halves.length === 1 ? gap !== 0 : gap < 1) return null;
  const all = [...head, ...Array<string>(gap).fill("0"), ...tail];
  if (all.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return { bits: 128, value: all.reduce((v, g) => (v << 16n) | BigInt(`0x${g}`), 0n) };
}

function matches(ip: string, rule: string): boolean {
  const [base = "", prefix, extra] = rule.split("/");
  const a = parseIp(ip);
  const b = parseIp(base);
  if (!a || !b || a.bits !== b.bits || extra !== undefined) return false;
  if (prefix !== undefined && !/^\d{1,3}$/.test(prefix)) return false;
  const length = prefix === undefined ? a.bits : Number(prefix);
  if (length > a.bits) return false;
  const shift = BigInt(a.bits - length);
  return a.value >> shift === b.value >> shift;
}

/** Fails closed: no address, no rules, or a malformed rule never lets anyone in. */
export function isAllowed(ip: string | null, allowed: string | undefined): boolean {
  if (!ip || !allowed) return false;
  return allowed.split(",").map((r) => r.trim()).filter(Boolean).some((r) => matches(ip, r));
}

export function deniedPage(ip: string | null): Response {
  const shown = (ip ?? "unknown").replace(/[^0-9a-fA-F:.]/g, "");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Not on the list</title><style>
body{margin:0;min-height:100vh;display:grid;place-items:center;font:17px/1.5 system-ui,sans-serif;background:#e9ece8;color:#1c2422}
main{max-width:26rem;padding:2rem}h1{font-size:1.6rem;margin:0 0 .5rem}code{font-size:1em;background:#fff;padding:.15em .4em;border-radius:4px;overflow-wrap:anywhere}
@media(prefers-color-scheme:dark){body{background:#161a19;color:#e6eae7}code{background:#252b29}}</style>
<main><h1>This board only opens from home</h1><p>Your address, <code>${shown}</code>, is not on the allow list. If your home IP changed, run <code>npm run deploy</code> from the project folder.</p></main></html>`;
  return new Response(html, { status: 403, headers: { "content-type": "text/html; charset=utf-8" } });
}
