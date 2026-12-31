import { expect, test, type Page } from "@playwright/test";
import type { Board, Status } from "../../src/shared/types";
// @ts-expect-error plain JS fixture
import { png } from "./shop.mjs";

const SHOTS = "docs/screenshots";

const shelves = (wall: number[], wood: number[]): Buffer => png(960, 640, (x: number, y: number) => {
  const shelf = [0.28, 0.5, 0.72].some((s) => Math.abs(y - s) < 0.014) && x > 0.16 && x < 0.84;
  const book = [0.28, 0.5, 0.72].some((s, row) => {
    const n = Math.floor((x - 0.18) / 0.028);
    const tall = 0.09 + ((n * 7 + row * 5) % 5) * 0.015;
    return x > 0.18 && x < 0.62 - row * 0.1 && y < s - 0.012 && y > s - tall;
  });
  const n = Math.floor((x - 0.18) / 0.028);
  if (shelf) return wood;
  if (book) return [[176, 88, 62], [64, 98, 92], [214, 178, 106], [92, 104, 138]][n % 4];
  return y > 0.88 ? [150, 118, 88] : wall;
});

const SEED: [string, string, number, Status, string?][] = [
  ["Built-in shelves either side of the chimney", "living", 8, "idea"],
  ["Window seat with storage under it", "bedroom", 13, "idea"],
  ["Herb planter by the back door", "garden", 2, "idea"],
  ["Swap the kitchen mixer tap", "kitchen", 3, "ready"],
  ["Hooks and a shoe rack", "hallway", 2, "ready"],
  ["Repaint the ceiling after the leak", "bathroom", 5, "ready"],
  ["Regrout the shower", "bathroom", 5, "doing"],
  ["Strip and oil the worktop", "kitchen", 8, "doing"],
  ["Replace the rotten fence panel", "garden", 5, "blocked", "Waiting for next door to agree a height"],
  ["Rehang the bedroom door", "bedroom", 3, "blocked", "Hinges on back order"],
  ["Bleed the radiators", "living", 1, "done"],
  ["Fix the squeaky stair", "hallway", 2, "done"],
];

const column = (page: Page, status: Status) => page.locator(`[data-column="${status}"]`);
const card = (page: Page, title: string) => page.locator("[data-card]", { hasText: title });
const titles = (page: Page, status: Status) => column(page, status).locator("[data-card] h3").allTextContents();
const settled = (page: Page) => page.waitForTimeout(650);

async function drag(page: Page, title: string, to: { x: number; y: number }, release = true) {
  const box = (await card(page, title).boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 18 });
  await page.waitForTimeout(250);
  if (release) { await page.mouse.up(); await settled(page); }
}

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => { throw e; });
  page.on("console", (m) => { if (m.type() === "error") throw new Error(m.text()); });
});

test("empty board, then quick add with the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Half-formed thoughts welcome")).toBeVisible();
  await page.keyboard.press("n");
  await page.getByLabel("Project title").fill("Clear the gutters");
  await page.keyboard.press("Enter");
  await expect(card(page, "Clear the gutters")).toBeVisible();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/quick-add.png` });
  await page.keyboard.press("Escape");

  await card(page, "Clear the gutters").click();
  await page.getByRole("button", { name: "Delete project" }).click();
  await page.getByRole("button", { name: "Delete project and its thread" }).click();
  await expect(card(page, "Clear the gutters")).toHaveCount(0);
});

test("seeded board", async ({ page, request }) => {
  for (const [title, roomId, points, status, blockedReason] of SEED.toReversed()) {
    const made = await request.post("/api/cards", { data: { title, roomId, points, status } });
    expect(made.ok()).toBeTruthy();
    if (blockedReason) await request.patch(`/api/cards/${(await made.json()).id}`, { data: { blockedReason } });
  }
  await page.goto("/");
  await expect(page.locator("[data-card]")).toHaveCount(SEED.length);
  await expect(card(page, "fence panel")).toContainText("next door");
});

test("mock-ups and a link preview, captured once", async ({ page, request }) => {
  await page.goto("/");
  await card(page, "Built-in shelves").click();
  await settled(page);
  await page.getByLabel("Your name").fill("Robin");
  await page.getByLabel("Comment", { exact: true }).fill("Two options for the alcove. I lean towards the darker wall.");
  await page.getByTestId("image-input").setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: shelves([226, 224, 214], [170, 126, 84]) },
    { name: "b.png", mimeType: "image/png", buffer: shelves([70, 92, 88], [196, 154, 108]) },
  ]);
  await expect(page.getByAltText("Ready to post")).toHaveCount(2);
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByAltText("Mock-up")).toHaveCount(2);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/mockups.png` });

  await page.getByRole("button", { name: "View mock-up full size" }).last().click();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/lightbox.png` });
  await page.keyboard.press("Escape");
  await expect(page.locator(".lightbox")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card(page, "Built-in shelves").locator("img")).toBeVisible();

  await card(page, "mixer tap").click();
  await page.getByLabel("Description").fill("35 mm hole, isolation valves are under the sink.");
  await page.getByLabel("Comment", { exact: true }).fill("This one fits: http://localhost:8798/tap");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  const preview = page.locator(".preview");
  await expect(preview).toContainText("Arc mixer tap, brushed brass");
  await expect(preview).toContainText("Harbour Taps & Basins");
  await expect(preview).toContainText("£164.00");
  await settled(page);

  // The shop now charges £999, but the snapshot must not move.
  await page.reload();
  await expect(preview).toContainText("£164.00");
  expect(await (await request.get("http://localhost:8798/hits")).text()).toBe("1");
  await expect(page.getByLabel("Description")).toHaveValue(/isolation valves/);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/link-preview.png` });
});

test("drag between columns, reorder, cancel, and survive a reload", async ({ page }) => {
  await page.goto("/");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/board.png` });

  const doing = (await column(page, "doing").boundingBox())!;
  await drag(page, "Hooks and a shoe rack", { x: doing.x + 100, y: doing.y + 40 }, false);
  const tilt = () => page.locator(".lifted").evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).b);
  await expect.poll(async () => Math.abs(await tilt())).toBeLessThan(0.01); // Level again once the pointer rests.
  await page.screenshot({ path: `${SHOTS}/dragging.png` });
  await page.mouse.up();
  await settled(page);
  expect(await titles(page, "doing")).toEqual(["Hooks and a shoe rack", "Regrout the shower", "Strip and oil the worktop"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const last = (await card(page, "Strip and oil").boundingBox())!;
  await drag(page, "Hooks and a shoe rack", { x: last.x + 60, y: last.y + 70 });
  const expected = ["Regrout the shower", "Strip and oil the worktop", "Hooks and a shoe rack"];
  expect(await titles(page, "doing")).toEqual(expected);

  const done = (await column(page, "done").boundingBox())!;
  await drag(page, "Hooks and a shoe rack", { x: done.x + 60, y: done.y + 60 }, false);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await settled(page);
  expect(await titles(page, "doing")).toEqual(expected);

  await page.reload();
  await expect(card(page, "Hooks")).toBeVisible();
  expect(await titles(page, "doing")).toEqual(expected);
});

test("keyboard moves", async ({ page }) => {
  await page.goto("/");
  await card(page, "Bleed the radiators").focus();
  await page.keyboard.press("Alt+ArrowDown");
  await expect.poll(() => titles(page, "done")).toEqual(["Fix the squeaky stair", "Bleed the radiators"]);
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(() => titles(page, "done")).toEqual(["Bleed the radiators", "Fix the squeaky stair"]);
});

test("sort by effort and room, filter, search", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("radio", { name: "Most effort" }).click();
  await expect.poll(() => titles(page, "idea")).toEqual([
    "Window seat with storage under it", "Built-in shelves either side of the chimney", "Herb planter by the back door",
  ]);
  await page.getByRole("radio", { name: "Least effort" }).click();
  await expect.poll(async () => (await titles(page, "idea"))[0]).toBe("Herb planter by the back door");
  await page.getByRole("radio", { name: "Room", exact: true }).click();
  await expect.poll(async () => (await titles(page, "idea"))[0]).toContain("Built-in shelves");

  await page.getByRole("group", { name: "Filter by room" }).getByRole("button", { name: /Bathroom/ }).click();
  await expect(page.locator("[data-card]")).toHaveCount(2);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/filtered.png` });
  await page.getByRole("button", { name: "All rooms" }).click();
  await page.keyboard.press("/");
  await page.keyboard.type("hinges");
  await expect(page.locator("[data-card]")).toHaveCount(1);
  await expect(card(page, "Rehang the bedroom door")).toBeVisible();
});

test("block with a reason, then finish, with history kept", async ({ page }) => {
  await page.goto("/");
  await card(page, "Regrout the shower").click();
  await page.getByRole("radio", { name: "Blocked" }).click();
  await page.getByLabel("What is it waiting on?").fill("Grout delivery");
  await page.keyboard.press("Enter");
  await expect(page.locator(".moved")).toContainText("In progress to Blocked");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/blocked.png` });
  await page.getByRole("radio", { name: "In progress" }).click();
  await expect(page.locator(".moved")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(card(page, "Regrout the shower")).not.toContainText("Grout delivery");
});

test("add, rename and delete a room", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Edit rooms" }).click();
  const rooms = page.getByRole("dialog", { name: "Edit rooms" });
  await expect(rooms.getByRole("button", { name: "Delete Kitchen" })).toBeDisabled();
  await rooms.getByLabel("New room").fill("Loft");
  await rooms.getByRole("button", { name: "Add", exact: true }).click();
  await expect(rooms.getByRole("button", { name: "Delete Loft" })).toBeVisible();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/rooms.png` });
  await rooms.getByRole("button", { name: "Delete Loft" }).click();
  await expect(rooms.getByRole("button", { name: "Delete Loft" })).toHaveCount(0);
});

test("a change made elsewhere shows up", async ({ page, request }) => {
  await page.goto("/");
  await expect(card(page, "Herb planter")).toBeVisible();
  const board = (await (await request.get("/api/board")).json()) as Board;
  const herb = board.cards.find((c) => c.title.startsWith("Herb"))!;
  await request.post(`/api/cards/${herb.id}/move`, { data: { status: "ready" } });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(column(page, "ready").getByText("Herb planter")).toBeVisible();
});

test("dark theme", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Use dark theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/dark.png` });
  await card(page, "Built-in shelves").click();
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/dark-detail.png` });
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("fits, scrolls sideways, and drags after a long press", async ({ page }) => {
    await page.goto("/");
    await expect(card(page, "Built-in shelves")).toBeVisible();
    await settled(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await page.screenshot({ path: `${SHOTS}/phone.png` });

    const before = await titles(page, "idea");
    const box = (await card(page, before[0]!).boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: string, x: number, y: number) =>
      cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", box.x + 80, box.y + 30);
    await page.waitForTimeout(400);
    for (let i = 1; i <= 12; i++) { await touch("touchMove", box.x + 80, box.y + 30 + i * 18); await page.waitForTimeout(16); }
    await page.waitForTimeout(200);
    await touch("touchEnd", 0, 0);
    await settled(page);
    expect(await titles(page, "idea")).toEqual([before[1], before[0]]);

    await card(page, "Built-in shelves").tap();
    await settled(page);
    await page.screenshot({ path: `${SHOTS}/phone-detail.png` });
  });
});
