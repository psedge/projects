import { expect, test, type Page } from "@playwright/test";
// @ts-expect-error plain JS fixture
import { shelves } from "./shop.mjs";

const SHOTS = "test-results/screens";
const settled = (page: Page) => page.waitForTimeout(650);

async function openNew(page: Page, title: string) {
  const made = await page.request.post("/api/cards", { data: { title, roomId: "kitchen", points: 3 } });
  await page.goto(`/?card=HOME-${(await made.json()).id}`);
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (e) => { throw e; });
  page.on("console", (m) => { if (m.type() === "error") throw new Error(m.text()); });
});

test("mock-ups and mood board tabs", async ({ page }) => {
  await openNew(page, "Window seat");
  await page.getByRole("radio", { name: "Mock-ups" }).click();
  await page.getByTestId("mockups-input").setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: shelves([210, 220, 214], [120, 96, 70]) },
    { name: "b.png", mimeType: "image/png", buffer: shelves([92, 74, 70], [206, 170, 120]) },
  ]);
  await expect(page.locator(".wall figure")).toHaveCount(2);
  const newest = page.locator(".wall figure").first();
  await newest.hover();
  await newest.getByRole("button", { name: "heart" }).click();
  await newest.getByPlaceholder("Add a comment").fill("The dark one");
  await page.keyboard.press("Enter");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/mockups.png` });

  await page.getByRole("radio", { name: "Mood board" }).click();
  await expect(page.locator(".wall figure")).toHaveCount(0);
  await page.getByLabel("Link to a picture").fill("http://localhost:8798/basin");
  await page.keyboard.press("Enter");
  await expect(page.locator(".wall figure")).toHaveCount(1);

  // A board offers its pins, and only the chosen one is copied.
  const pin = { url: "https://www.pinterest.com/pin/1/", image: "https://i.pinimg.com/736x/a/b.jpg", title: "Brass" };
  await page.route("**/pins", (route) => route.request().postDataJSON().image
    ? route.continue({ postData: JSON.stringify({ ...pin, image: "http://localhost:8798/tap.png" }) }) : route.fulfill({ json: { choices: [pin, { ...pin, url: "https://www.pinterest.com/pin/2/", title: "Other" }] } }));
  await page.route("https://i.pinimg.com/**", (route) => route.fulfill({ contentType: "image/png", body: shelves([200, 190, 170], [90, 70, 50]) }));
  await page.getByLabel("Link to a picture").fill("https://www.pinterest.com/someone/taps/");
  await page.getByRole("button", { name: "Pull in" }).click();
  await page.getByRole("button", { name: /Brass.*Keep/ }).click();
  await expect(page.getByText("Added", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.locator(".wall figure")).toHaveCount(2);

  await page.locator(".wall-open").first().click();
  await expect(page.locator(".lightbox a")).toContainText("pinterest.com");
  await settled(page);
  await page.keyboard.press("Escape");
  await page.locator(".wall figure").first().hover();
  await page.locator(".wall-remove").first().click();
  await expect(page.locator(".wall figure")).toHaveCount(1);
  await page.locator(".wall-open").click();
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.locator(".wall figure")).toHaveCount(0);
  await page.reload();
  await page.getByRole("radio", { name: "Mock-ups 2" }).click();
  await expect(page.locator(".wall figure")).toHaveCount(2);
  await expect(page.locator(".wall figure").first()).toContainText("The dark one");
  await expect(page.locator(".wall figure").first().getByRole("button", { name: "heart" })).toHaveAttribute("aria-pressed", "true");
});

test("measurements: add, size, drag in 3D, and keep", async ({ page }) => {
  await openNew(page, "Worktop");
  await page.getByRole("radio", { name: "Measurements" }).click();
  await expect(page.locator(".room-size").first()).toHaveText("400");
  await page.getByLabel("Width, cm").fill("360");
  await expect(page.locator(".room-size").first()).toHaveText("360");
  await page.getByRole("button", { name: "Add something" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Island");
  const island = page.locator(".block");
  await island.getByLabel("Width, cm").fill("120");
  await expect(page.locator(".room-labels .strong")).toHaveText("Island 120 × 60 × 90");

  await settled(page);
  const before = await island.getByLabel("From left, cm").inputValue();
  const label = (await page.locator(".room-labels .strong").boundingBox())!;
  const grab = { x: label.x + label.width / 2, y: label.y + label.height / 2 + 32 };
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 70, grab.y + 5, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => Number(await island.getByLabel("From left, cm").inputValue())).toBeLessThan(Number(before) - 10);
  const after = await island.getByLabel("From left, cm").inputValue();
  await page.screenshot({ path: `${SHOTS}/measure.png` });

  await island.getByLabel("Height, cm").fill("300");
  await expect(page.getByText("Doesn't fit in this room")).toBeVisible();
  await island.getByLabel("Height, cm").fill("90");
  await page.keyboard.press("Escape"); // Closing straight away must still save.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.reload();
  await page.locator("[data-card]", { hasText: "Worktop" }).click();
  await page.getByRole("radio", { name: "Measurements" }).click();
  await page.getByLabel("Name", { exact: true }).focus();
  await expect(page.locator(".block").getByLabel("From left, cm")).toHaveValue(after);
});

test("dress a room, save the view, and see changes made elsewhere", async ({ page }) => {
  await openNew(page, "Nook");
  const id = new URL(page.url()).searchParams.get("card")!.replace("HOME-", "");
  await page.getByRole("radio", { name: "Measurements" }).click();
  await page.getByLabel("Walls", { exact: true }).selectOption("zellige");
  await page.getByRole("button", { name: "Add something" }).click();
  await page.getByLabel("Shape").selectOption("drawers");
  await page.getByLabel("Pulled out, cm").fill("30");
  await page.getByLabel("Finish").selectOption("oak");
  await expect.poll(async () => (await (await page.request.get(`/api/cards/${id}/plan`)).json()).space?.blocks[0]).toMatchObject({ shape: "drawers", open: 30, finish: "oak" });
  await page.getByRole("button", { name: "Save as mock-up" }).click();
  await expect(page.getByRole("radio", { name: "Mock-ups 1" })).toBeVisible();

  const { space } = await (await page.request.get(`/api/cards/${id}/plan`)).json();
  expect(space.walls.finish).toBe("zellige");
  await page.request.put(`/api/cards/${id}/space`, { data: { ...space, width: 222 } });
  await expect(page.locator(".room-size").first()).toHaveText("222", { timeout: 9000 });
});

test("a room's layout is where its projects start", async ({ page, browser }) => {
  const made = await (await page.request.post("/api/rooms", { data: { name: "Snug" } })).json();
  const card = async (title: string) => (await (await page.request.post("/api/cards", { data: { title, roomId: made.id, points: 3 } })).json()).id as string;
  const [first, second] = [await card("Snug shelves"), await card("Snug rug")];
  const room = async () => (await (await page.request.get("/api/board")).json()).rooms.find((r: { id: string }) => r.id === made.id).space;
  const own = async (id: string) => (await (await page.request.get(`/api/cards/${id}/plan`)).json()).space;
  const width = (p: Page) => p.locator(".measure").getByLabel("Width, cm").first();

  await page.goto("/");
  await page.getByRole("button", { name: "Edit rooms" }).click();
  await page.getByRole("button", { name: "Layout for Snug" }).click();
  await width(page).fill("350");
  await page.getByRole("button", { name: "Add something" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Fireplace");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/room-layout.png` });
  await page.keyboard.press("Escape"); // Closing straight away must still save.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await room())?.blocks[0]?.name).toBe("Fireplace");
  await page.getByRole("button", { name: "Edit rooms" }).click();
  await expect(page.getByRole("button", { name: "Layout for Snug" })).toHaveText("350 × 300");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Layout for Kitchen" }).click({ trial: true }); // Nothing may cover the first room.
  await page.getByRole("button", { name: "Change paint for Kitchen" }).click({ trial: true });
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/phone-rooms.png` });
  await page.setViewportSize({ width: 1440, height: 900 });

  // Looking does not make a copy. Changing something does, and the room stays as it was.
  await page.goto(`/?card=HOME-${first}`);
  await page.getByRole("radio", { name: "Measurements" }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Fireplace");
  await expect(page.getByText("This is Snug's layout")).toBeVisible();
  expect(await own(first)).toBeNull();
  await width(page).fill("320");
  await expect(page.getByText("This project has its own layout")).toBeVisible();
  expect((await own(first)).blocks[0].name).toBe("Fireplace");
  expect((await room()).width).toBe(350);

  // A project that follows the room sees the room change while it is open.
  const other = await browser.newPage();
  await other.goto(`/?card=HOME-${second}`);
  await other.getByRole("radio", { name: "Measurements" }).click();
  await expect(width(other)).toHaveValue("350");
  await page.getByRole("button", { name: "Use for all of Snug" }).click();
  await page.getByRole("button", { name: "Replace Snug's layout" }).click();
  await expect(width(other)).toHaveValue("320", { timeout: 9000 });
  await other.close();
  await expect.poll(() => own(first)).toBeNull();

  // Undoing the only change goes back to following the room.
  await width(page).fill("290");
  await expect.poll(async () => (await own(first))?.width).toBe(290);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => own(first)).toBeNull();

  await width(page).fill("280");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/own-layout.png` });
  await page.getByRole("button", { name: "Go back to Snug's" }).click();
  await page.getByRole("button", { name: "Discard this project's layout" }).click();
  await expect(width(page)).toHaveValue("320");
  await page.waitForTimeout(1000); // The edit that was waiting must not come back.
  expect(await own(first)).toBeNull();
});

test("undo a slip, lock positions, and hide the labels", async ({ page }) => {
  await openNew(page, "Sideboard");
  const id = new URL(page.url()).searchParams.get("card")!.replace("HOME-", "");
  const saved = async () => (await (await page.request.get(`/api/cards/${id}/plan`)).json()).space;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const measure = () => page.getByRole("radio", { name: "Measurements" }).click();
  await measure();
  await expect(button("Undo")).toBeDisabled();
  await page.getByRole("button", { name: "Add something" }).click();
  const block = page.locator(".block");
  await block.getByLabel("Name", { exact: true }).pressSequentially("Sideboard");
  await block.getByLabel("Width, cm").fill("140");
  const left = block.getByLabel("From left, cm");
  const drag = async () => {
    await settled(page);
    const label = (await page.locator(".room-labels .strong").boundingBox())!;
    const from = { x: label.x + label.width / 2, y: label.y + label.height / 2 + 32 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 70, from.y + 5, { steps: 10 });
    await page.mouse.up();
  };
  const start = await left.inputValue();
  await drag();
  await expect(left).not.toHaveValue(start);
  const slipped = await left.inputValue();
  await expect.poll(async () => String((await saved())?.blocks[0].left)).toBe(slipped);

  // The slip can still be undone after closing the card.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator("[data-card]", { hasText: "Sideboard" }).click();
  await measure();
  await button("Undo").click();
  await expect.poll(async () => String((await saved()).blocks[0].left)).toBe(start);
  await button("Redo").click();
  await expect.poll(async () => String((await saved()).blocks[0].left)).toBe(slipped);
  await page.locator(".room-view canvas").click({ position: { x: 8, y: 60 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => String((await saved()).blocks[0].left)).toBe(start);

  await button("Lock positions").click();
  await expect.poll(async () => (await saved()).locked).toBe(true);
  await block.getByLabel("Name", { exact: true }).focus();
  await expect(left).toBeDisabled();
  await drag();
  await page.waitForTimeout(1000);
  expect(String((await saved()).blocks[0].left)).toBe(start);
  await page.screenshot({ path: `${SHOTS}/locked.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page);
  const [views, tools] = [(await page.getByRole("button", { name: "Save as mock-up" }).boundingBox())!, (await page.locator(".room-tools").boundingBox())!];
  expect(tools.y + tools.height).toBeLessThanOrEqual(views.y + 1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await button("Lock positions").click();
  await expect(left).toBeEnabled();

  await button("Labels").click();
  await expect(page.locator(".room-size").first()).toBeHidden();
  await page.reload();
  await measure();
  await expect(page.locator(".room-size").first()).toBeHidden();
  await button("Labels").click();
  await expect(page.locator(".room-size").first()).toBeVisible();

  // A change from elsewhere is a step as well. A name typed letter by letter is only one.
  await page.request.put(`/api/cards/${id}/space`, { data: { ...(await saved()), width: 222 } });
  await expect(page.locator(".room-size").first()).toHaveText("222", { timeout: 9000 });
  await button("Undo").click();
  await expect(page.locator(".room-size").first()).toHaveText("400");
  await expect(button("Undo")).toBeDisabled();
});

test("save versions of a design, and branch from an earlier one", async ({ page }) => {
  await openNew(page, "Alcove");
  const id = new URL(page.url()).searchParams.get("card")!.replace("HOME-", "");
  const plan = async () => (await page.request.get(`/api/cards/${id}/plan`)).json();
  const width = page.locator(".measure").getByLabel("Width, cm").first();
  const menu = page.getByRole("dialog", { name: "Versions" });
  const toggle = page.getByRole("button", { name: "Versions", exact: true });
  const save = async (name: string) => {
    await menu.getByLabel("Version name").fill(name);
    await page.keyboard.press("Enter");
    await expect(menu.getByRole("button", { name: `Open ${name}`, exact: true })).toBeDisabled(); // On screen now.
  };
  await page.getByRole("radio", { name: "Measurements" }).click();
  await width.fill("300");
  await toggle.click(); // Straight away, before the edit has been saved.
  await save("Narrow");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole("radio", { name: "Measurements" })).toBeVisible(); // Only the menu closed.
  await width.click();
  await width.fill("500");
  await toggle.click();
  await expect(menu).toContainText("Changed since Narrow");
  await save("Wide");

  // Unsaved work is kept when switching away from it.
  await width.click(); // Closes the menu.
  await width.fill("555");
  await toggle.click();
  await menu.getByRole("button", { name: "Open Narrow" }).click();
  await expect(width).toHaveValue("300");
  await expect(menu.getByRole("button", { name: "Open Before Narrow" })).toBeVisible();
  await width.click();
  await width.fill("320");
  await toggle.click();
  await save("Narrow with a step");
  await expect(menu.locator("li").first()).toContainText("from Narrow");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/versions.png` });
  const { versions, space } = await plan();
  const named = (name: string) => versions.find((v: { name: string }) => v.name === name);
  expect(versions.map((v: { name: string; space: { width: number } }) => [v.name, v.space.width])).toEqual([["Narrow", 300], ["Wide", 500], ["Before Narrow", 555], ["Narrow with a step", 320]]);
  expect(named("Before Narrow").from).toBe(named("Wide").id);
  expect(named("Narrow with a step").from).toBe(named("Narrow").id);
  expect(space).toMatchObject({ width: 320, version: named("Narrow with a step").id });

  // Switching is a step that can be undone. Nothing was unsaved, so no extra copy is made.
  await menu.getByRole("button", { name: "Open Wide" }).click();
  await expect(width).toHaveValue("500");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(width).toHaveValue("320");
  await expect.poll(async () => (await plan()).space.width).toBe(320);
  expect((await plan()).versions).toHaveLength(4);

  await toggle.click();
  await menu.getByRole("button", { name: "Delete Before Narrow" }).click();
  await menu.getByRole("button", { name: "Delete Before Narrow for good" }).click();
  await expect(menu.locator("li")).toHaveCount(3);
  await page.reload();
  await page.getByRole("radio", { name: "Measurements" }).click();
  await toggle.click();
  await expect(menu.getByRole("button", { name: "Open Narrow with a step" })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page);
  expect(await page.locator(".detail").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await menu.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/phone-versions.png` });
});

test("a new project starts in the room being viewed", async ({ page }) => {
  await page.goto("/");
  const filter = page.getByRole("group", { name: "Filter by room" });
  const chosen = page.locator('.quick-add .room-picker [aria-pressed="true"]');
  await filter.getByRole("button", { name: "Bedroom" }).click();
  await page.getByRole("button", { name: "New project" }).click();
  await expect(chosen).toHaveText("Bedroom");
  await filter.getByRole("button", { name: "Bathroom" }).click(); // With the form still open.
  await expect(chosen).toHaveText("Bathroom");
  await filter.getByRole("button", { name: "All rooms" }).click();
  await expect(chosen).toHaveText("Bathroom");
});

test("to-do list: add, tick quickly, edit, remove", async ({ page }) => {
  await openNew(page, "Shelf");
  const input = page.getByLabel("New to-do");
  for (const text of ["Buy brackets", "Find the studs", "Paint"]) { await input.fill(text); await page.keyboard.press("Enter"); }
  await page.getByRole("checkbox", { name: "Buy brackets" }).click();
  await page.getByRole("checkbox", { name: "Find the studs" }).click();
  await page.getByLabel("Edit: Paint").fill("Paint it sage");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-card]", { hasText: "Shelf" })).toContainText("2/3");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/todos.png` });
  await page.locator(".todos li", { hasText: "Find the studs" }).hover();
  await page.getByRole("button", { name: "Remove: Find the studs" }).click();
  await expect(page.locator("[data-card]", { hasText: "Shelf" })).toContainText("1/2");
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Buy brackets" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: "Paint it sage" })).not.toBeChecked();
});

test("mood board: react, comment, filter and sort", async ({ page }) => {
  await openNew(page, "Palette");
  await page.getByRole("radio", { name: "Mood board" }).click();
  await page.getByTestId("mood-input").setInputFiles([[210, 220, 214], [92, 74, 70], [170, 120, 90]].map((c, i) =>
    ({ name: `${i}.png`, mimeType: "image/png", buffer: shelves(c, [120, 96, 70]) })));
  const figures = page.locator(".wall figure");
  await expect(figures).toHaveCount(3);
  const src = (i: number) => figures.nth(i).locator("img").getAttribute("src");
  const [newest, middle, oldest] = [await src(0), await src(1), await src(2)];
  await figures.nth(1).hover();
  await figures.nth(1).getByRole("button", { name: "star" }).click();
  await figures.nth(2).hover();
  await figures.nth(2).getByRole("button", { name: "heart" }).click();
  await figures.nth(2).getByPlaceholder("Add a comment").fill("This one for the hall");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Second thoughts");
  await page.keyboard.press("Enter");
  await page.getByRole("radio", { name: "By reaction" }).click();
  await expect.poll(async () => [await src(0), await src(1), await src(2)]).toEqual([oldest, middle, newest]);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/mood.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await settled(page);
  expect(await page.locator(".detail").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Only star, 1" }).click();
  await expect(figures).toHaveCount(1);
  expect(await src(0)).toBe(middle);
  await figures.first().getByRole("button", { name: "star" }).click(); // The last star goes, so the filter lifts.
  await expect(figures).toHaveCount(3);
  await page.waitForTimeout(500);
  await page.reload();
  await page.getByRole("radio", { name: "Mood board" }).click();
  await expect(figures.nth(2).getByLabel("Comment on picture")).toHaveValue("");
  await expect(figures.nth(2)).toContainText("This one for the hall");
  await expect(figures.nth(2)).toContainText("Second thoughts");
  await expect(figures.nth(2).getByRole("button", { name: "heart" })).toHaveAttribute("aria-pressed", "true");
});

test("two devices with different names react and comment on a post", async ({ page, browser }) => {
  await openNew(page, "Lamp");
  const other = await (await browser.newContext()).newPage();
  const signIn = async (p: Page, name: string) => {
    await p.goto("/");
    await p.getByRole("button", { name: "Settings" }).click();
    await p.getByLabel("My name").fill(name);
    if (name === "Robin") { await settled(p); await p.screenshot({ path: `${SHOTS}/settings.png` }); }
    await p.keyboard.press("Enter");
    await expect(p.getByRole("button", { name: `Settings, signed as ${name}` })).toBeFocused();
    await p.locator("[data-card]", { hasText: "Lamp" }).click();
  };
  await signIn(page, "Robin");
  await page.getByLabel("Comment", { exact: true }).fill("Found one: http://localhost:8798/basin");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  const post = page.locator(".comment");
  await post.hover();
  await post.getByRole("button", { name: "heart" }).click();
  await post.getByPlaceholder("Add a comment").fill("Comes in brass too");
  await page.keyboard.press("Enter");

  await signIn(other, "Sam");
  const theirs = other.locator(".comment");
  await expect(theirs).toContainText("Robin Comes in brass too");
  await theirs.hover();
  await theirs.getByRole("button", { name: "heart" }).click();
  await theirs.getByPlaceholder("Add a comment").fill("Brass please");
  await other.keyboard.press("Enter");

  await expect(post).toContainText("Sam Brass please", { timeout: 9000 });
  await expect(post.getByRole("button", { name: "heart, from Robin, Sam" })).toHaveAttribute("aria-pressed", "true");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/responses.png` });
  await page.getByRole("radio", { name: "Ready" }).click();
  await expect(page.locator(".moved")).toContainText("by Robin");
  await post.getByText("Brass please").hover();
  await page.getByRole("button", { name: "Delete comment: Brass please" }).click();
  await expect(post).not.toContainText("Brass please");
  await other.context().close();
});

test("changes stream to other devices, and survive a lost connection", async ({ page, browser }) => {
  await page.goto("/");
  const other = await (await browser.newContext()).newPage();
  // Lets the test cut the line, and count tries to get back.
  let tries = 0;
  let down = false;
  let cut = async () => {};
  await other.routeWebSocket("**/api/live", (ws) => {
    tries++;
    if (down) return void ws.close();
    const server = ws.connectToServer();
    cut = async () => { await server.close(); await ws.close(); };
  });
  await other.goto("/");
  await expect.poll(() => tries).toBe(1);
  await other.waitForTimeout(500);

  const quick = { timeout: 2000 }; // Well under the backup timers.
  const { id } = await (await page.request.post("/api/cards", { data: { title: "Streamed", roomId: "kitchen", points: 3 } })).json();
  const theirs = other.locator("[data-card]", { hasText: "Streamed" });
  await expect(theirs).toBeVisible(quick);
  await page.request.post(`/api/cards/${id}/move`, { data: { status: "doing" } });
  await expect(other.locator('[data-column="doing"]')).toContainText("Streamed", quick);
  await expect(theirs).toHaveCount(1); // The old place fades out first.
  await theirs.click();
  await page.request.post(`/api/cards/${id}/todos`, { data: { text: "Buy flex" } });
  await expect(other.getByRole("checkbox", { name: "Buy flex" })).toBeVisible(quick);

  down = true;
  await cut();
  await expect.poll(() => tries, { timeout: 9000 }).toBeGreaterThan(2); // Keeps trying.
  await page.request.post(`/api/cards/${id}/todos`, { data: { text: "Find the fuse" } });
  down = false;
  await expect(other.getByRole("checkbox", { name: "Find the fuse" })).toBeVisible({ timeout: 12000 });
  const before = tries;
  await other.waitForTimeout(1500);
  expect(tries).toBe(before); // Settled again.
  await page.request.post(`/api/cards/${id}/todos`, { data: { text: "Hang it" } });
  await expect(other.getByRole("checkbox", { name: "Hang it" })).toBeVisible(quick);
  await other.context().close();
});

test("a new version is found on coming back to the page, and loads by itself", async ({ page }) => {
  await page.goto("/");
  await page.waitForTimeout(500);
  await page.route("/", async (route) => {
    if (route.request().isNavigationRequest()) return route.continue();
    await route.fulfill({ contentType: "text/html", body: '<script src="/assets/index-NEW.js"></script>' });
  });
  page.removeAllListeners("console"); // The missing file below is reported there.
  let asks = 0;
  await page.route("/assets/index-NEW.js", (route) => route.fulfill({ status: ++asks > 1 ? 200 : 404, body: "" }));
  const reloaded = page.waitForEvent("load", { timeout: 12_000 });
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await reloaded;
  expect(asks).toBe(2); // It waited for the file to arrive.
});

test("a new version waits for an open card to close", async ({ page }) => {
  let cut = async () => {};
  await page.routeWebSocket("**/api/live", (ws) => {
    const server = ws.connectToServer();
    cut = async () => { await server.close(); await ws.close(); };
  });
  await openNew(page, "Versions");
  await page.getByLabel("Comment", { exact: true }).fill("Half a thought");
  await page.waitForTimeout(500);
  await page.route("/", async (route) => {
    if (route.request().isNavigationRequest()) return route.continue();
    await route.fulfill({ contentType: "text/html", body: '<script src="/assets/index-NEW.js"></script>' });
  });
  await page.route("/assets/index-NEW.js", (route) => route.fulfill({ body: "" }));
  await cut();
  await expect(page.getByText("There's a new version.")).toBeVisible({ timeout: 9000 });
  await page.waitForTimeout(2000);
  await expect(page.getByLabel("Comment", { exact: true })).toHaveValue("Half a thought");
  const reloaded = page.waitForEvent("load");
  await page.keyboard.press("Escape");
  await reloaded;
  await expect(page.getByText("There's a new version.")).toHaveCount(0);
});

test("measurements: a wall sofa bed switches between hanging, sofa and bed", async ({ page }) => {
  await openNew(page, "Guest bed");
  await page.getByRole("radio", { name: "Measurements" }).click();
  await page.getByRole("button", { name: "Add something" }).click();
  await page.getByLabel("Shape").selectOption("sofabed");
  const bed = page.locator(".block");
  await expect(bed.getByLabel("Depth, cm")).toHaveValue("74");
  // From unselected, so the first click has to both select it and switch it.
  await page.getByRole("button", { name: "Add something" }).click();
  await page.getByRole("button", { name: "On the wall" }).click();
  await expect(page.getByRole("button", { name: "On the wall" })).toHaveAttribute("aria-pressed", "true");
  await expect(bed.first().getByLabel("Depth, cm")).toHaveValue("16");
  await page.getByRole("button", { name: "Bed", exact: true }).click();
  await expect(bed.first().getByLabel("Width, cm")).toHaveValue("135");
  await expect(bed.first().getByLabel("Depth, cm")).toHaveValue("200");
  await page.getByRole("button", { name: "Lock positions" }).click();
  await expect(page.getByRole("button", { name: "Sofa", exact: true })).toBeDisabled();
});

test("thread: sort by newest and by reaction, and edit your own posts", async ({ page }) => {
  await openNew(page, "Sorting");
  const id = new URL(page.url()).searchParams.get("card")!.replace("HOME-", "");
  const say = (author: string, body: string) => page.request.post(`/api/cards/${id}/comments`, { data: { author, body } });
  const thread = (await (await say("Robin", "First http://localhost:8798/basin")).json()).thread;
  await page.request.post(`/api/cards/${id}/comments/${thread.entries[0].id}/replies`, { data: { author: "Someone", body: "Nice won" } });
  await page.request.patch(`/api/cards/${id}/comments/${thread.entries[0].id}`, { data: { author: "Robin", heart: true } });
  await say("Someone", "Second");
  await say("Robin", "Third");
  await page.reload();
  const posts = page.locator(".comment");
  await expect(posts.nth(2)).toContainText("Third");
  await page.getByRole("radio", { name: "Newest" }).click();
  await expect(posts.first()).toContainText("Third");
  await page.getByRole("radio", { name: "By reaction" }).click();
  await expect(posts.first()).toContainText("First");
  await expect(posts.nth(1)).toContainText("Third");
  await page.reload();
  await expect(page.getByRole("radio", { name: "By reaction" })).toBeChecked(); // Remembered.

  // Nobody is signed in here, so only unsigned words can be changed.
  await expect(posts.getByRole("button", { name: "Edit", exact: true })).toHaveCount(1);
  const mine = posts.filter({ hasText: "Second" });
  await mine.hover();
  await mine.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Edit post").fill("Scrap this");
  await page.keyboard.press("Escape");
  await expect(mine).toContainText("Second");
  await mine.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByLabel("Edit post").fill("Second, with a link http://localhost:8798/basin");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/edit-post.png` });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const after = posts.filter({ hasText: "Second, with a link" });
  await expect(after.locator(".preview")).toBeVisible();
  await expect(after.locator(".edited")).toBeVisible();

  await posts.first().getByText("Nice won").hover();
  await page.getByRole("button", { name: "Edit comment: Nice won" }).click();
  await page.getByLabel("Edit comment", { exact: true }).fill("Nice one");
  await page.keyboard.press("Enter");
  await expect(posts.first()).toContainText("Nice one edited");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/thread-sorted.png` });
  await page.reload();
  await expect(posts.first()).toContainText("Nice one edited");
  await expect(after).toBeVisible();
});
