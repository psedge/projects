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
