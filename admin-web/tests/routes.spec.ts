import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/admin/v1/**", async (route) => {
    await route.fulfill({ contentType: "application/json", body: "[]" });
  });
});

for (const [path, heading] of [
  ["/reports", "Open reports"],
  ["/feedback", "Feedback"],
]) {
  test(`${path} supports a deep link and empty state`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    await expect(page.getByText("No records.")).toBeVisible();
  });
}

test("forbidden reads have an explicit state", async ({ page }) => {
  await page.route("**/api/admin/v1/reports?**", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "forbidden", message: "request is not authorized" },
      }),
    }),
  );
  await page.goto("/reports");
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toBeVisible();
});

test("report rows render the relay response contract", async ({ page }) => {
  await page.route("**/api/admin/v1/reports?**", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "0e6caad8-1e18-4cd7-84fa-7264103f0a08",
          communityId: "6d474feb-c50a-44e4-a0b5-f30532df49bc",
          communityHost: "design.buzz.xyz",
          reporterPubkey: "21".repeat(32),
          targetKind: "event",
          target: "12".repeat(32),
          reportType: "spam",
          status: "open",
          createdAt: "2026-07-17T17:30:00Z",
        },
      ]),
    }),
  );
  await page.goto("/reports");
  await expect(page.getByText("design.buzz.xyz")).toBeVisible();
  await expect(page.getByText("spam")).toBeVisible();
  await expect(page.getByText("Unknown date")).toHaveCount(0);
});

test("event report detail renders the reported message content", async ({
  page,
}) => {
  const id = "0e6caad8-1e18-4cd7-84fa-7264103f0a08";
  await page.route(`**/api/admin/v1/reports/${id}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id,
        communityId: "6d474feb-c50a-44e4-a0b5-f30532df49bc",
        communityHost: "design.buzz.xyz",
        reporterPubkey: "21".repeat(32),
        targetKind: "event",
        target: "12".repeat(32),
        reportType: "spam",
        status: "open",
        createdAt: "2026-07-17T17:30:00Z",
        message: {
          authorPubkey: "31".repeat(32),
          content:
            "This is the complete reported message.\nIt preserves lines.",
          createdAt: "2026-07-17T17:25:00Z",
          deletedAt: null,
        },
      }),
    }),
  );

  await page.goto(`/reports/${id}`);
  await expect(
    page.getByText("This is the complete reported message.", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText("31".repeat(32))).toBeVisible();
  await expect(
    page.getByText("Message content is unavailable", { exact: false }),
  ).toHaveCount(0);
});

test("event report detail explains when message content is unavailable", async ({
  page,
}) => {
  const id = "0e6caad8-1e18-4cd7-84fa-7264103f0a09";
  await page.route(`**/api/admin/v1/reports/${id}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id,
        communityId: "6d474feb-c50a-44e4-a0b5-f30532df49bc",
        communityHost: "design.buzz.xyz",
        reporterPubkey: "21".repeat(32),
        targetKind: "event",
        target: "12".repeat(32),
        reportType: "spam",
        status: "open",
        createdAt: "2026-07-17T17:30:00Z",
        message: null,
      }),
    }),
  );

  await page.goto(`/reports/${id}`);
  await expect(
    page.getByText("Message content is unavailable", { exact: false }),
  ).toBeVisible();
});

test("feedback cards open the complete submission", async ({ page }) => {
  const id = "feed0000-0000-4000-8000-000000000001";
  const fullBody = `${"Long feedback ".repeat(30)}end of feedback`;
  await page.route(`**/api/admin/v1/feedback/${id}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id,
        communityId: "6d474feb-c50a-44e4-a0b5-f30532df49bc",
        communityHost: "design.buzz.xyz",
        eventId: "31".repeat(32),
        submitterPubkey: "21".repeat(32),
        category: "needs-work",
        body: fullBody,
        tags: [],
        eventCreatedAt: "2026-07-17T17:25:00Z",
        receivedAt: "2026-07-17T17:30:00Z",
      }),
    }),
  );
  await page.route("**/api/admin/v1/feedback", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id,
          communityId: "6d474feb-c50a-44e4-a0b5-f30532df49bc",
          communityHost: "design.buzz.xyz",
          submitterPubkey: "21".repeat(32),
          category: "needs-work",
          bodySummary: `${fullBody.slice(0, 240)}…`,
          receivedAt: "2026-07-17T17:30:00Z",
        },
      ]),
    }),
  );

  await page.goto("/feedback");
  const card = page.locator(".feedback-record");
  await expect(card.locator(".record-provenance")).toContainText(
    "design.buzz.xyz",
  );
  await card.locator(".feedback-main-link").click();
  await expect(page).toHaveURL(`/feedback/${id}`);
  await expect(
    page.getByRole("heading", { name: "Feedback detail" }),
  ).toBeVisible();
  await expect(
    page.getByText("end of feedback", { exact: false }),
  ).toBeVisible();
});

test("feedback can be searched and filtered by community and time", async ({
  page,
}) => {
  const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  await page.route("**/api/admin/v1/feedback", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "recent",
          communityId: "one",
          communityHost: "design.buzz.xyz",
          submitterPubkey: "21".repeat(32),
          category: "bug",
          bodySummary: "Composer freezes after sleep",
          receivedAt: recent,
        },
        {
          id: "old",
          communityId: "two",
          communityHost: "engineering.buzz.xyz",
          submitterPubkey: "22".repeat(32),
          category: "praise",
          bodySummary: "Calls are much more reliable",
          receivedAt: old,
        },
      ]),
    }),
  );

  await page.goto("/feedback");
  await expect(page.getByText("2 of 2 submissions")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search feedback" }).fill("calls");
  await expect(page.getByText("Calls are much more reliable")).toBeVisible();
  await expect(page.getByText("Composer freezes after sleep")).toHaveCount(0);

  await page.getByRole("searchbox", { name: "Search feedback" }).fill("");
  await page.getByLabel("Community").selectOption("design.buzz.xyz");
  await expect(page.getByText("Composer freezes after sleep")).toBeVisible();
  await expect(page.getByText("Calls are much more reliable")).toHaveCount(0);

  await page.getByLabel("Community").selectOption("all");
  await page.getByLabel("Received").selectOption("day");
  await expect(page.getByText("Composer freezes after sleep")).toBeVisible();
  await expect(page.getByText("Calls are much more reliable")).toHaveCount(0);
});

test("feedback status is stored locally by feedback id", async ({ page }) => {
  await page.route("**/api/admin/v1/feedback", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "feedback-one",
          communityId: "one",
          communityHost: "design.buzz.xyz",
          submitterPubkey: "21".repeat(32),
          category: "bug",
          bodySummary: "Composer freezes after sleep",
          receivedAt: new Date().toISOString(),
        },
      ]),
    }),
  );

  await page.goto("/feedback");
  await page.getByRole("checkbox", { name: "Acted on" }).check();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Acted on" })).toBeChecked();
  await page.getByLabel("Status").selectOption("acted-on");
  await expect(page.getByText("Composer freezes after sleep")).toBeVisible();
  await page.getByLabel("Status").selectOption("pending");
  await expect(page.getByText("No matching feedback.")).toBeVisible();
});

test("feedback attachments render from imeta without raw markdown", async ({
  page,
}) => {
  const id = "feedback-with-attachments";
  const imageUrl = `https://design.buzz.xyz/media/${"a".repeat(64)}.png`;
  const fileUrl = `https://design.buzz.xyz/media/${"b".repeat(64)}.txt`;
  await page.route(`**/api/admin/v1/feedback/${id}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id,
        communityId: "one",
        communityHost: "design.buzz.xyz",
        eventId: "31".repeat(32),
        submitterPubkey: "21".repeat(32),
        category: "bug",
        body: `Composer froze.\n![image](${imageUrl})\n[diagnostics.txt](${fileUrl})`,
        tags: [
          [
            "imeta",
            `url ${imageUrl}`,
            "m image/png",
            `x ${"a".repeat(64)}`,
            "size 48213",
            "dim 1280x720",
            "filename screenshot.png",
          ],
          [
            "imeta",
            `url ${fileUrl}`,
            "m text/plain",
            `x ${"b".repeat(64)}`,
            "size 391",
            "filename diagnostics.txt",
          ],
        ],
        eventCreatedAt: "2026-07-17T17:25:00Z",
        receivedAt: "2026-07-17T17:30:00Z",
      }),
    }),
  );

  await page.goto(`/feedback/${id}`);
  await expect(
    page.getByText("Composer froze.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("![image]", { exact: false })).toHaveCount(0);
  await expect(
    page.getByRole("img", { name: "screenshot.png" }),
  ).toHaveAttribute(
    "src",
    `/api/admin/v1/feedback/${id}/attachments/${"a".repeat(64)}`,
  );
  await expect(
    page.getByRole("link", { name: /diagnostics.txt/ }),
  ).toHaveAttribute(
    "href",
    `/api/admin/v1/feedback/${id}/attachments/${"b".repeat(64)}`,
  );
  const fileHeight = await page
    .locator(".file-attachment")
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(fileHeight).toBeLessThan(100);
});

async function measureContrast(
  page: import("@playwright/test").Page,
  selector: string,
) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`Element not found: ${sel}`);

    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("2D canvas context unavailable");

    const parseRgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = "rgba(0, 0, 0, 0)";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, aByte] = ctx.getImageData(0, 0, 1, 1).data;
      return { r, g, b, a: aByte / 255 };
    };

    const blend = (
      fg: { r: number; g: number; b: number; a: number },
      bg: { r: number; g: number; b: number },
    ) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
    });

    const chain: Array<{ r: number; g: number; b: number; a: number }> = [];
    let cur: Element | null = el;
    while (cur) {
      const bg = parseRgba(getComputedStyle(cur).backgroundColor);
      if (bg.a > 0) chain.push(bg);
      cur = cur.parentElement;
    }

    let bgRgb = matchMedia("(prefers-color-scheme: dark)").matches
      ? { r: 16, g: 19, b: 24 }
      : { r: 215, g: 231, b: 246 };
    for (let i = chain.length - 1; i >= 0; i--) {
      bgRgb = blend(chain[i], bgRgb);
    }

    const fgRaw = parseRgba(getComputedStyle(el).color);
    const fgRgb = blend(fgRaw, bgRgb);

    const lum = (c: { r: number; g: number; b: number }) => {
      const toLin = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * toLin(c.r) + 0.7152 * toLin(c.g) + 0.0722 * toLin(c.b);
    };

    const l1 = lum(fgRgb);
    const l2 = lum(bgRgb);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }, selector);
}

test("keyboard navigation: skip link, focus order without duplicate row stops, and clear filters", async ({
  page,
}) => {
  await page.route("**/api/admin/v1/feedback", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "fb-1",
          communityId: "one",
          communityHost: "design.buzz.xyz",
          submitterPubkey: "21".repeat(32),
          category: "bug",
          bodySummary: "Keyboard test item",
          receivedAt: new Date().toISOString(),
        },
      ]),
    }),
  );

  await page.goto("/feedback");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to main content" }),
  ).toBeFocused();

  // Each feedback card exposes one keyboard link (no duplicate arrow Tab stop).
  await expect(page.locator(".feedback-record").getByRole("link")).toHaveCount(
    1,
  );
  await expect(page.locator(".record-open-link")).toHaveAttribute(
    "aria-hidden",
    "true",
  );

  // Filtered empty state provides a Clear filters button.
  await page.getByRole("searchbox", { name: "Search feedback" }).fill("zzz");
  await expect(page.getByText("No matching feedback.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Keyboard test item")).toBeVisible();
});

test("loading state exposes status role and aria-busy", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });

  await page.route("**/api/admin/v1/reports?**", async (route) => {
    await pending;
    await route.fulfill({ contentType: "application/json", body: "[]" });
  });

  await page.goto("/reports");
  const status = page.getByRole("status");
  await expect(status).toHaveText("Loading…");
  await expect(status).toHaveAttribute("aria-busy", "true");
  release();
  await expect(page.getByText("No records.")).toBeVisible();
});

test("long hosts and messages wrap cleanly on 375px mobile width", async ({
  page,
}) => {
  const longHost =
    "very-long-unbroken-community-subdomain-name-for-mobile-overflow-test-1234567890.buzz.example.com";
  const longMessage = `https://example.com/${"unbroken-segment-".repeat(12)}end`;
  const reportId = "rep-long-1";
  const feedbackId = "fb-long-1";

  await page.setViewportSize({ width: 375, height: 812 });
  await page.route("**/api/admin/v1/reports?**", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: reportId,
          communityId: "one",
          communityHost: longHost,
          reporterPubkey: "21".repeat(32),
          targetKind: "event",
          target: "12".repeat(32),
          reportType: "spam",
          status: "open",
          createdAt: "2026-07-17T17:30:00Z",
        },
      ]),
    }),
  );
  await page.route(`**/api/admin/v1/reports/${reportId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: reportId,
        communityId: "one",
        communityHost: longHost,
        reporterPubkey: "21".repeat(32),
        targetKind: "event",
        target: "12".repeat(32),
        reportType: "spam",
        status: "open",
        note: longMessage,
        createdAt: "2026-07-17T17:30:00Z",
        message: {
          authorPubkey: "31".repeat(32),
          content: longMessage,
          createdAt: "2026-07-17T17:25:00Z",
          deletedAt: null,
        },
      }),
    }),
  );
  await page.route("**/api/admin/v1/feedback", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: feedbackId,
          communityId: "one",
          communityHost: longHost,
          submitterPubkey: "21".repeat(32),
          category: "bug",
          bodySummary: longMessage,
          receivedAt: "2026-07-17T17:30:00Z",
        },
      ]),
    }),
  );
  await page.route(`**/api/admin/v1/feedback/${feedbackId}`, (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        id: feedbackId,
        communityId: "one",
        communityHost: longHost,
        eventId: "31".repeat(32),
        submitterPubkey: "21".repeat(32),
        category: "bug",
        body: longMessage,
        tags: [],
        eventCreatedAt: "2026-07-17T17:25:00Z",
        receivedAt: "2026-07-17T17:30:00Z",
      }),
    }),
  );

  for (const path of [
    "/reports",
    `/reports/${reportId}`,
    "/feedback",
    `/feedback/${feedbackId}`,
  ]) {
    await page.goto(path);
    await expect(
      page.locator("article").getByText(longHost).first(),
    ).toBeVisible();
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(fits, `Horizontal overflow on ${path}`).toBe(true);
  }
});

test("dark mode meets WCAG AA contrast for headings, muted labels, and error states", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/api/admin/v1/feedback", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "fb-dark",
          communityId: "one",
          communityHost: "design.buzz.xyz",
          submitterPubkey: "21".repeat(32),
          category: "bug",
          bodySummary: "Dark mode contrast verification",
          receivedAt: "2026-07-17T17:30:00Z",
        },
      ]),
    }),
  );

  await page.goto("/feedback");
  await expect(page.getByText("Dark mode contrast verification")).toBeVisible();

  expect(await measureContrast(page, "h1")).toBeGreaterThanOrEqual(4.5);
  expect(
    await measureContrast(page, ".record-primary strong"),
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    await measureContrast(page, ".record-date span"),
  ).toBeGreaterThanOrEqual(4.5);
  expect(await measureContrast(page, ".result-count")).toBeGreaterThanOrEqual(
    4.5,
  );

  await page.route("**/api/admin/v1/reports?**", (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "forbidden", message: "request is not authorized" },
      }),
    }),
  );
  await page.goto("/reports");
  await expect(
    page.getByRole("heading", { name: "Access denied" }),
  ).toBeVisible();
  expect(await measureContrast(page, ".state.error p")).toBeGreaterThanOrEqual(
    4.5,
  );
});
