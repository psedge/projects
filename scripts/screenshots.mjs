// Fills a throwaway local board with a pretend house and photographs it for the README.
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";

const PORT = 8795;
const SHOP = 8794;
const BASE = `http://localhost:${PORT}`;
const OUT = "docs/screenshots";
const photo = (name) => readFileSync(`docs/demo/${name}.jpg`);

rmSync(".wrangler/demo", { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const shop = createServer((req, res) => {
  if (req.url === "/tap.jpg") return res.writeHead(200, { "content-type": "image/jpeg" }).end(photo("tap-4"));
  res.writeHead(200, { "content-type": "text/html" }).end(`<head><meta property="og:site_name" content="Harbour Taps"><meta property="og:title" content="Pull-out spray mixer, polished chrome">
    <meta property="og:description" content="Swivels through 360 degrees and fits a standard 35 mm hole. Ten-year guarantee."><meta property="og:image" content="/tap.jpg">
    <meta property="product:price:amount" content="164"><meta property="product:price:currency" content="GBP"></head>`);
}).listen(SHOP);
const server = spawn("npx", ["wrangler", "dev", "--port", PORT, "--inspector-port", "9250", "--persist-to", ".wrangler/demo", "--var", "PREVIEW_ALLOW_PRIVATE:1"],
  { stdio: "ignore", detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false" } });
const stop = () => { try { process.kill(-server.pid); } catch {} shop.close(); };

const call = async (method, path, body) => {
  const response = await fetch(BASE + path, { method, body: body instanceof Buffer ? body : body && JSON.stringify(body) });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.json();
};

try {
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}/api/board`).then((r) => r.ok, () => false)) break;
    if (i > 60) throw new Error("The local server did not start");
    await new Promise((r) => setTimeout(r, 500));
  }

  const ids = {};
  const upload = async (card, name) => {
    const bytes = photo(name);
    const { key } = await call("POST", `/api/cards/${card}/media`, bytes);
    const at = (i) => bytes.readUInt16BE(i);
    for (let i = 2; ; i += 2 + at(i + 2)) if (bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc2) return { key, width: at(i + 7), height: at(i + 5) };
  };
  const add = async (name, title, roomId, points, status, { mockups = [], mood = [], reason } = {}) => {
    const { id } = await call("POST", "/api/cards", { title, roomId, points, status });
    ids[name] = id;
    for (const [section, names] of [["mood", mood], ["mockups", mockups]]) {
      for (const n of names) await call("POST", `/api/cards/${id}/pictures`, { section, images: [await upload(id, n)] });
    }
    if (reason) await call("PATCH", `/api/cards/${id}`, { blockedReason: reason });
  };
  const say = (name, author, body, images = []) => call("POST", `/api/cards/${ids[name]}/comments`, { author, body, images });

  // Newest goes on top, so each column is added from the bottom up.
  await add("herbs", "Raised beds along the back wall", "garden", 5, "idea");
  await add("bedroom", "Softer light in the bedroom", "bedroom", 3, "idea", { mockups: ["bedroom-2"] });
  await add("window", "Window seat on the landing", "hallway", 13, "idea");
  await add("bath", "Green tiles behind the basin", "bathroom", 8, "ready", { mockups: ["bath-2"] });
  await add("hooks", "Hooks and a shoe rack", "hallway", 2, "ready");
  await add("worktop", "Strip and oil the worktop", "kitchen", 5, "doing");
  await add("kitchen", "A kitchen that faces the window", "kitchen", 13, "doing", {
    mockups: ["kitchen-1", "kitchen-0", "kitchen-3"],
    mood: ["wood-1", "linen-3", "kitchen-2", "ceramic-2", "plaster-1", "tap-1", "linen-2", "ceramic-0", "linen-4", "tap-3"],
  });
  await add("door", "Rehang the bedroom door", "bedroom", 3, "blocked", { reason: "Hinges on back order" });
  await add("fence", "Replace the rotten fence panels", "garden", 5, "blocked", { mockups: ["garden-0"], reason: "Waiting for next door to agree a height" });
  await add("stair", "Fix the squeaky stair", "hallway", 2, "done");
  await add("border", "Plant up the front border", "garden", 3, "done", { mockups: ["garden-4"] });

  await call("PATCH", `/api/cards/${ids.kitchen}`, { description: "Keep the sink under the window. Everything else can move." });
  await say("kitchen", "Robin", "Found a tap that clears the sill when the window opens. https://harbourtaps.example/mixer".replace("https://harbourtaps.example/mixer", `http://localhost:${SHOP}/mixer`));
  await say("kitchen", "Sam", "This is the feeling I'm after: dark wood, plates on show, low sun.", [await upload(ids.kitchen, "tap-3")]);
  for (const [text, done] of [["Measure the chimney breast", true], ["Ask about moving the gas", true], ["Order worktop samples", false], ["Choose the tap", false]]) {
    const { plan } = await call("POST", `/api/cards/${ids.kitchen}/todos`, { text });
    if (done) await call("PATCH", `/api/cards/${ids.kitchen}/todos/${plan.todos.at(-1).id}`, { done });
  }
  const { mood, mockups } = await (await fetch(`${BASE}/api/cards/${ids.kitchen}/plan`)).json();
  const marks = [
    [9, { heart: ["Robin", "Sam"] }, [["Sam", "This is it"], ["Robin", "Plates on show, yes"]]], [8, { heart: ["Sam"], star: ["Robin"] }, [["Robin", "For the blind"]]],
    [7, { star: ["Sam"] }, []], [6, { thinking: ["Robin"] }, [["Robin", "Too pale next to oak?"]]], [2, { heart: ["Robin"] }, [["Sam", "This light"]]], [0, { star: ["Robin"] }, []],
  ];
  const respond = async (path, reactions, replies) => {
    for (const [r, names] of Object.entries(reactions)) for (const author of names) await call("PATCH", path, { [r]: true, author });
    for (const [author, body] of replies) await call("POST", `${path}/replies`, { author, body });
  };
  for (const [i, reactions, replies] of marks) await respond(`/api/cards/${ids.kitchen}/pictures/${mood[i].id}`, reactions, replies);
  await respond(`/api/cards/${ids.kitchen}/pictures/${mockups[2].id}`, { heart: ["Robin", "Sam"] }, [["Sam", "The sink stays under the window. Yes"]]);
  await respond(`/api/cards/${ids.kitchen}/pictures/${mockups[1].id}`, { thinking: ["Sam"] }, [["Robin", "Where would the bins go?"]]);
  const { entries } = await (await fetch(`${BASE}/api/cards/${ids.kitchen}/thread`)).json();
  await respond(`/api/cards/${ids.kitchen}/comments/${entries[0].id}`, { heart: ["Sam"], thinking: ["Robin"] }, [["Sam", "Does it come in brass?"], ["Robin", "Brass is £40 more"]]);
  const block = (name, paint, width, depth, height, left, back, up = 0) => ({ id: name, name, paint, width, depth, height, left, back, up });
  await call("PUT", `/api/cards/${ids.kitchen}/space`, { width: 420, depth: 340, height: 240, blocks: [
    block("Sink run", "putty", 300, 62, 90, 60, 0), block("Fridge", "sky", 60, 65, 185, 0, 0),
    block("Plate shelf", "ochre", 120, 25, 35, 240, 0, 145), block("Dresser", "clay", 45, 140, 90, 0, 110),
    block("Island", "sage", 150, 80, 90, 160, 160),
  ] });

  await call("PUT", "/api/rooms/kitchen/space", { width: 420, depth: 340, height: 240, blocks: [
    block("Chimney breast", "cream", 130, 40, 240, 145, 0), block("Radiator", "white", 16, 110, 60, 0, 150, 12), block("Boiler", "white", 45, 34, 75, 375, 0, 140),
  ] });

  const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", args: ["--enable-unsafe-swiftshader"] });
  const open = async (options = {}) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.5, ...options });
    await page.addInitScript(() => localStorage.setItem("projects:name", "Robin"));
    // The pretend shop runs on this machine. Show a believable address instead.
    await page.route("**/thread", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replaceAll(`http://localhost:${SHOP}`, "https://harbourtaps.example") });
    });
    return page;
  };
  const shoot = async (page, name) => {
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1100);
    await page.screenshot({ path: `${OUT}/${name}.jpg`, type: "jpeg", quality: 84 });
  };
  const tab = (page, name) => page.getByRole("radio", { name }).click();
  const scroll = async (page) => {
    await page.waitForTimeout(700); // The panel is still widening.
    await page.locator(".detail").evaluate((el) => el.scrollTo(0, el.querySelector(".tabs").offsetTop - 24));
  };
  const kitchen = `${BASE}/?card=HOME-${ids.kitchen}`;

  const page = await open();
  await page.goto(BASE);
  await shoot(page, "board");
  const box = await page.locator("[data-card]", { hasText: "Green tiles" }).boundingBox();
  await page.mouse.move(box.x + 90, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 330, box.y + 110, { steps: 24 });
  await shoot(page, "dragging");
  await page.keyboard.press("Escape");
  await page.mouse.up();

  await page.goto(kitchen);
  await shoot(page, "card");
  await scroll(page);
  await shoot(page, "thread");
  await tab(page, "Mood board");
  await scroll(page);
  await shoot(page, "mood-board");
  await tab(page, "Mock-ups");
  await scroll(page);
  await shoot(page, "mockups");
  await tab(page, "Measurements");
  await page.locator('[data-block="Island"] .block-name').focus();
  await page.waitForTimeout(600);
  await scroll(page);
  await shoot(page, "measurements");

  await page.goto(BASE);
  await page.getByRole("button", { name: "Edit rooms" }).click();
  await page.getByRole("button", { name: "Layout for Kitchen" }).click();
  await shoot(page, "room-layout");

  const dark = await open({ colorScheme: "dark" });
  await dark.goto(BASE);
  await shoot(dark, "dark");

  const phone = await open({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await phone.goto(BASE);
  await phone.locator("[data-board]").evaluate((el) => el.scrollTo(el.querySelectorAll("section")[2].offsetLeft - 18, 0));
  await shoot(phone, "phone");
  await phone.goto(kitchen);
  await tab(phone, "Mood board");
  await scroll(phone);
  await shoot(phone, "phone-mood");
  await browser.close();
} finally {
  stop();
}
