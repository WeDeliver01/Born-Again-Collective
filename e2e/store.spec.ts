import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/** Serious and critical accessibility problems fail the test; minor ones are left to review. */
async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    blocking.map((v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(" ")).join(", ")})`),
  ).toEqual([]);
}

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Refused to/i.test(m.text())) errors.push(m.text());
  });
  return errors;
}

test("home, shop and policy pages load, are accessible and send security headers", async ({ page }) => {
  const errors = watchErrors(page);
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  const h = res!.headers();
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  await expect(page.locator("h1").first()).toBeVisible();
  await expectAccessible(page);

  await page.goto("/shop");
  await expect(page.locator("a[href^='/products/']").first()).toBeVisible();
  await expectAccessible(page);

  for (const slug of ["terms", "returns", "privacy", "shipping"]) {
    const r = await page.goto(`/pages/${slug}`);
    expect(r?.status(), slug).toBe(200);
  }
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test("a shopper can put a tee in the bag and reach delivery options at checkout", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/shop");
  await page.locator("a[href^='/products/']").first().click();
  await expect(page.locator("h1").first()).toBeVisible();
  await expectAccessible(page);

  // Make sure each option (size, colour) has a choice that is in stock.
  for (const group of await page.locator("fieldset").all()) {
    const options = group.locator("button[aria-pressed]");
    if (!(await options.count()) || (await group.locator("button[aria-pressed='true']").count())) continue;
    await options.and(page.locator(":not([disabled])")).first().click();
  }
  const add = page.getByRole("button", { name: /add to bag/i }).first();
  test.skip(!(await add.isEnabled()), "First product in the shop is not buyable right now");
  await add.click();
  await expect(page.getByText(/added to your bag/i).first()).toBeVisible();

  await page.goto("/cart");
  await expect(page.getByRole("heading", { name: "Your bag" })).toBeVisible();
  await expectAccessible(page);

  await page.goto("/checkout");
  await expect(page.getByLabel(/email/i).first()).toBeVisible();
  await expectAccessible(page);
  expect(errors).toEqual([]);
});

test("unknown links fail safely", async ({ page, request }) => {
  expect((await page.goto("/products/this-does-not-exist"))?.status()).toBe(404);
  // A forged recovery link opens nobody's bag.
  await page.goto("/cart/recover/00000000-0000-4000-8000-000000000000?t=forged");
  await expect(page.getByRole("heading", { name: /your bag is empty/i })).toBeVisible();
  // Webhooks refuse unsigned deliveries.
  const hook = await request.post("/api/webhooks/yoco", { data: { type: "payment.succeeded" } });
  expect(hook.status()).toBe(401);
  // The admin is not reachable signed out.
  await page.goto("/admin/orders");
  await expect(page).toHaveURL(/\/admin\/login/);
});
