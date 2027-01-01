import { expect, type Page, test } from "@playwright/test";

const OWNER_A = "aa".repeat(32);
const OWNER_B = "bb".repeat(32);
const LONG_REPO_ID = "long-repo";
const LONG_REPO_NAME =
  "super-long-unbroken-repository-name-for-mobile-overflow-verification-1234567890";
const LONG_REPO_DESC =
  "This_is_an_intentionally_unbroken_description_token_to_verify_wrapping_on_narrow_mobile_viewports_without_horizontal_overflow_1234567890";
const LONG_BRANCH =
  "feature/very-long-unbroken-branch-name-that-must-truncate-cleanly-on-mobile";

function repoEvent({
  id = LONG_REPO_ID,
  name = LONG_REPO_NAME,
  description = LONG_REPO_DESC,
  owner = OWNER_A,
  contributors = [OWNER_B],
  createdAt = 1_798_700_000,
}: {
  id?: string;
  name?: string;
  description?: string;
  owner?: string;
  contributors?: string[];
  createdAt?: number;
} = {}) {
  return {
    id: "11".repeat(32),
    pubkey: owner,
    created_at: createdAt,
    kind: 30617,
    tags: [
      ["d", id],
      ["name", name],
      ["description", description],
      ["clone", `https://example.buzz.local/git/${id}.git`],
      ...contributors.map((pk) => ["p", pk]),
    ],
    content: "",
    sig: "22".repeat(64),
  };
}

function refsEvent({
  id = LONG_REPO_ID,
  owner = OWNER_A,
  branch = LONG_BRANCH,
  sha = "abcdef1234567890abcdef1234567890abcdef12",
}: {
  id?: string;
  owner?: string;
  branch?: string;
  sha?: string;
} = {}) {
  return {
    id: "33".repeat(32),
    pubkey: owner,
    created_at: 1_798_700_100,
    kind: 30618,
    tags: [
      ["d", id],
      ["HEAD", `ref: refs/heads/${branch}`],
      [`refs/heads/${branch}`, sha],
    ],
    content: "",
    sig: "44".repeat(64),
  };
}

async function mockRelay(
  page: Page,
  handler: (filter: { kinds?: number[] }) => unknown[],
) {
  await page.routeWebSocket("**/127.0.0.1:4173/**", (ws) => {
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as unknown[];
      if (msg[0] === "REQ" && typeof msg[1] === "string") {
        const subId = msg[1];
        const filter = (msg[2] ?? {}) as { kinds?: number[] };
        for (const ev of handler(filter)) {
          ws.send(JSON.stringify(["EVENT", subId, ev]));
        }
        ws.send(JSON.stringify(["EOSE", subId]));
      }
    });
  });
}

async function measureContrast(page: Page, selector: string) {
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

    let bgRgb = document.documentElement.classList.contains("dark")
      ? { r: 23, g: 23, b: 23 }
      : { r: 243, g: 243, b: 243 };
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
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    return { ratio, fgRgb, bgRgb };
  }, selector);
}

test("repos page distinguishes relay error from empty state and supports retry", async ({
  page,
}) => {
  let closedOnce = true;
  await page.routeWebSocket("**/127.0.0.1:4173/**", (ws) => {
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw)) as unknown[];
      if (msg[0] === "REQ" && typeof msg[1] === "string") {
        if (closedOnce) {
          ws.send(JSON.stringify(["CLOSED", msg[1], "relay unavailable"]));
        } else {
          ws.send(
            JSON.stringify([
              "EVENT",
              msg[1],
              repoEvent({ id: "recovered", name: "recovered-repo" }),
            ]),
          );
          ws.send(JSON.stringify(["EOSE", msg[1]]));
        }
      }
    });
  });

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Could not load repositories" }),
  ).toBeVisible();
  await expect(page.getByText("This community is empty")).toHaveCount(0);

  closedOnce = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(
    page.getByRole("link", { name: "recovered-repo" }),
  ).toBeVisible();
});

test("repos page shows true empty state and search clear action", async ({
  page,
}) => {
  await mockRelay(page, () => []);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "This community is empty" }),
  ).toBeVisible();

  await page.unrouteAll();
  await mockRelay(page, (filter) =>
    filter.kinds?.includes(30617)
      ? [
          repoEvent({
            id: "alpha",
            name: "alpha-project",
            description: "Main app",
          }),
        ]
      : [],
  );
  await page.reload();

  const search = page.getByRole("searchbox", { name: "Find a repository" });
  await expect(search).toBeVisible();
  await search.fill("nonexistent-query");
  await expect(
    page.getByRole("heading", { name: "No matching repositories" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByRole("link", { name: "alpha-project" })).toBeVisible();
});

test("keyboard navigation: skip link, ARIA repo tabs, and focusable pubkey buttons", async ({
  page,
}) => {
  await mockRelay(page, (filter) => {
    if (filter.kinds?.includes(30617)) return [repoEvent()];
    if (filter.kinds?.includes(30618)) return [refsEvent()];
    return [];
  });

  await page.goto("/");
  await page.keyboard.press("Tab");
  const skipLink = page.getByRole("link", { name: "Skip to main content" });
  await expect(skipLink).toBeFocused();

  // Owner pubkey and contributor avatar are keyboard-focusable buttons.
  const ownerButton = page.getByRole("button", {
    name: `Repository owner ${OWNER_A}`,
  });
  await expect(ownerButton).toBeVisible();
  await ownerButton.focus();
  await expect(ownerButton).toBeFocused();

  // Navigate to repo detail and verify WAI-ARIA tab keyboard navigation.
  await page.getByRole("link", { name: LONG_REPO_NAME }).click();
  const codeTab = page.getByRole("tab", { name: "Code" });
  const commitsTab = page.getByRole("tab", { name: "Commits" });
  await expect(codeTab).toHaveAttribute("aria-selected", "true");
  await expect(commitsTab).toHaveAttribute("aria-selected", "false");

  await codeTab.focus();
  await page.keyboard.press("ArrowRight");
  await expect(commitsTab).toBeFocused();
  await expect(commitsTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Commits" })).toBeVisible();

  await page.keyboard.press("ArrowLeft");
  await expect(codeTab).toBeFocused();
  await expect(codeTab).toHaveAttribute("aria-selected", "true");
});

test("long names and mobile 375px layout have zero horizontal overflow and show People", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await mockRelay(page, (filter) => {
    if (filter.kinds?.includes(30617)) return [repoEvent()];
    if (filter.kinds?.includes(30618)) return [refsEvent()];
    return [];
  });

  await page.goto("/");
  await expect(page.getByRole("link", { name: LONG_REPO_NAME })).toBeVisible();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();

  const homeOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(homeOverflow).toBe(true);

  await page.getByRole("link", { name: LONG_REPO_NAME }).click();
  await expect(
    page.getByRole("heading", { name: LONG_REPO_NAME }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "People" })).toBeVisible();

  const detailOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(detailOverflow).toBe(true);
});

test("dark mode meets WCAG AA contrast across repos and invite pages", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await mockRelay(page, (filter) =>
    filter.kinds?.includes(30617) ? [repoEvent()] : [],
  );

  await page.goto("/");
  await expect(page.getByRole("link", { name: LONG_REPO_NAME })).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/dark/);

  const ownerContrast = await measureContrast(
    page,
    `button[aria-label="Repository owner ${OWNER_A}"]`,
  );
  expect(ownerContrast.ratio).toBeGreaterThanOrEqual(4.5);

  const avatarContrast = await measureContrast(
    page,
    `button[aria-label="Public key ${OWNER_A}"]`,
  );
  expect(avatarContrast.ratio).toBeGreaterThanOrEqual(4.5);

  await page.route("**/api/join-policy", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        policy: {
          terms_markdown: "# Terms",
          privacy_markdown: "# Privacy",
          age_attestation_required: true,
          version: "policy-v1",
        },
      }),
    });
  });
  await page.route("https://api.github.com/**", async (route) => {
    await route.fulfill({ status: 500 });
  });

  await page.goto("/invite/dark-test");
  await expect(
    page.getByRole("heading", { name: "You're invited to" }),
  ).toBeVisible();
  const inviteHeadingContrast = await measureContrast(page, "h1");
  expect(inviteHeadingContrast.ratio).toBeGreaterThanOrEqual(4.5);

  const policyTextContrast = await measureContrast(
    page,
    '[data-testid="invite-join-policy-notice"] label',
  );
  expect(policyTextContrast.ratio).toBeGreaterThanOrEqual(4.5);
});

test("invite page handles join-policy error with retry and traps focus in policy dialog", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  let failPolicy = true;
  await page.route("**/api/join-policy", async (route) => {
    if (failPolicy) {
      await route.fulfill({ status: 500 });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        policy: {
          terms_markdown: "# Terms of Service\n\nPlease be kind.",
          privacy_markdown: "# Privacy Policy",
          age_attestation_required: false,
          version: "policy-v1",
        },
      }),
    });
  });
  await page.route("https://api.github.com/**", async (route) => {
    await route.fulfill({ status: 500 });
  });

  await page.goto("/invite/retry-code");
  await expect(
    page.getByText("Could not load community join requirements."),
  ).toBeVisible();

  failPolicy = false;
  await page.getByRole("button", { name: "Retry" }).click();

  const termsTrigger = page.getByRole("button", { name: "Terms of Service" });
  await expect(termsTrigger).toBeVisible();
  await termsTrigger.click();

  const dialog = page.getByRole("dialog", { name: "Terms of Service" });
  await expect(dialog).toBeVisible();
  const closeButton = dialog.getByRole("button", { name: "Close" });
  await expect(closeButton).toBeFocused();

  // Tab stays trapped inside the dialog.
  await page.keyboard.press("Tab");
  await expect(closeButton).toBeFocused();

  // Escape closes the policy dialog and restores focus to Terms of Service.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(termsTrigger).toBeFocused();

  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(mobileOverflow).toBe(true);
});
