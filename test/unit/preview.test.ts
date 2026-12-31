import { describe, expect, it } from "vitest";
import { findUrls } from "../../src/shared/types";
import { sniffImage } from "../../src/worker/media";
import { decodeEntities, isPublicUrl, parseMeta } from "../../src/worker/preview";

describe("findUrls", () => {
  it("trims punctuation but keeps balanced brackets", () => {
    expect(findUrls("See https://a.com/x. (or https://b.com/y) and https://en.wikipedia.org/wiki/Tap_(valve)!"))
      .toEqual(["https://a.com/x", "https://b.com/y", "https://en.wikipedia.org/wiki/Tap_(valve)"]);
  });
  it("ignores repeats and other schemes", () => {
    expect(findUrls("https://a.com https://a.com javascript:alert(1) ftp://x.com")).toEqual(["https://a.com"]);
  });
});

describe("isPublicUrl", () => {
  it.each(["https://example.com/a", "http://shop.example.co.uk"])("accepts %s", (u) =>
    expect(isPublicUrl(new URL(u))).toBe(true));
  it.each([
    "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "http://localhost/", "http://router.lan/",
    "http://nas.local/", "https://example.com:8443/", "https://user:pw@example.com/", "ftp://example.com/",
  ])("refuses %s", (u) => expect(isPublicUrl(new URL(u))).toBe(false));
});

describe("parseMeta", () => {
  it("prefers Open Graph, decodes entities, formats a price", async () => {
    const meta = await parseMeta(`<head><title>Fallback</title>
      <meta property="og:title" content="Tap &amp; Basin &#x2013; &#39;Oslo&#39;">
      <meta name="description" content="  Brushed   brass ">
      <meta property="og:image" content="/i.jpg?a=1&amp;b=2">
      <meta property="product:price:amount" content="1,249.50"><meta property="product:price:currency" content="GBP"></head>`);
    expect(meta).toEqual({
      title: "Tap & Basin – 'Oslo'", description: "Brushed brass", site: "",
      image: "/i.jpg?a=1&b=2", price: "£1,249.50",
    });
  });
  it("falls back to <title>, ignoring SVG titles", async () => {
    const meta = await parseMeta("<head><title>Paint</title></head><body><svg><title>Icon</title></svg>");
    expect(meta.title).toBe("Paint");
  });
});

it("decodeEntities leaves unknown entities alone", () => {
  expect(decodeEntities("&bogus; &#0; &lt;b&gt;")).toBe("&bogus; &#0; <b>");
});

it("sniffImage refuses SVG and HTML", () => {
  const bytes = (s: string) => new TextEncoder().encode(s);
  expect(sniffImage(bytes("<svg xmlns=..."))).toBeNull();
  expect(sniffImage(bytes("<!doctype html>"))).toBeNull();
  expect(sniffImage(bytes("GIF89a........"))).toBe("gif");
});
