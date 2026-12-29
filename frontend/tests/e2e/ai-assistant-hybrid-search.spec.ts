import { expect, test, type Page, type Request } from "@playwright/test";

const hybridEndpoint = "**/api/v1/ai/search/hybrid";
const keywordEndpoint = "**/api/v1/documents/search?*";
const query = "sampling distribution";
const keywordDocument = { id: 7, title: "Statistics notes", subject: "Statistics", module_id: 2, category: "notes" };

function hybridItem(title: string) {
  return {
    document_id: 7,
    title,
    subject: "Statistics",
    module_id: 2,
    category: "notes",
    slug: null,
    snippet: "The distribution of a sample statistic.",
    page_number: 4,
    score: 0.9,
    match_type: "hybrid",
  };
}

async function openSearch(page: Page, signIn = false) {
  await page.goto("/?search=1");
  if (signIn) {
    await page.getByRole("button", { name: "Alice" }).click();
    await expect(page.getByText("Student session ready")).toBeVisible();
  }
  await page.getByRole("button", { name: "Search", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Command Palette" });
  const semantic = palette.getByRole("button", { name: "Semantic", exact: true });
  await expect(semantic).toHaveAttribute("aria-pressed", "false");
  return { palette, semantic, input: palette.getByRole("combobox") };
}

test.beforeEach(async ({ page }) => {
  await page.route("https://test.supabase.invalid/**", route => {
    const url = new URL(route.request().url());
    return route.fulfill({ json: url.pathname.endsWith("/profiles") ? { full_name: "Test" } : [] });
  });
  await page.route("**/api/v1/ai/status", route => {
    expect(route.request().headers().authorization).toBeUndefined();
    return route.fulfill({ json: { hybrid_search: true } });
  });
});

test("guests use keyword search and receive a sign-in prompt for semantic search", async ({ page }) => {
  let hybridCalls = 0;
  await page.route(hybridEndpoint, route => {
    hybridCalls++;
    return route.abort();
  });
  await page.route(keywordEndpoint, route => {
    expect(route.request().method()).toBe("GET");
    expect(new URL(route.request().url()).searchParams.get("query")).toBe(query);
    return route.fulfill({ json: { data: [keywordDocument] } });
  });

  const { palette, semantic, input } = await openSearch(page);
  await input.fill(query);
  await expect(palette.getByRole("option", { name: /Statistics notes/ })).toBeVisible();
  await semantic.click();
  await expect(page.getByRole("dialog", { name: "Try semantic search" })).toBeVisible();
  await expect(palette).toHaveCount(0);
  expect(hybridCalls).toBe(0);
});

test("successful semantic fallback shows returned keyword matches without a second request", async ({ page }) => {
  let keywordCalls = 0;
  await page.route(keywordEndpoint, route => {
    keywordCalls++;
    return route.fulfill({ json: { data: [] } });
  });
  await page.route(hybridEndpoint, route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers().authorization).toBe("Bearer alice");
    expect(route.request().postDataJSON()).toEqual({
      request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
      query,
      limit: 8,
    });
    return route.fulfill({ json: {
      mode: "keyword",
      fallback_reason: "quota_exceeded",
      items: [{ ...hybridItem(keywordDocument.title), snippet: "", page_number: null, match_type: "keyword" }],
    } });
  });

  const { palette, semantic, input } = await openSearch(page, true);
  await semantic.click();
  await expect(semantic).toHaveAttribute("aria-pressed", "true");
  await input.fill(`  ${query}  `);
  await expect(palette.getByText("Semantic limit reached. Showing keyword matches.")).toBeVisible();
  const result = palette.getByRole("option", { name: /Statistics notes/ });
  await expect(result.getByText("Keyword", { exact: true })).toBeVisible();
  expect(keywordCalls).toBe(0);
});

test("failed semantic requests fall back to ordinary keyword search", async ({ page }) => {
  const searches: string[] = [];
  await page.route(hybridEndpoint, route => {
    searches.push("POST hybrid");
    return route.fulfill({ status: 503, json: { detail: { code: "unavailable" } } });
  });
  await page.route(keywordEndpoint, route => {
    searches.push(`${route.request().method()} keyword`);
    expect(new URL(route.request().url()).searchParams.get("query")).toBe(query);
    return route.fulfill({ json: { data: [keywordDocument] } });
  });

  const { palette, semantic, input } = await openSearch(page, true);
  await semantic.click();
  await input.fill(query);
  await expect(palette.getByText("Semantic search unavailable. Showing keyword matches.")).toBeVisible();
  const result = palette.getByRole("option", { name: /Statistics notes/ });
  await expect(result.getByText("Keyword", { exact: true })).toBeVisible();
  expect(searches).toEqual(["POST hybrid", "GET keyword"]);
});

test("a new query cancels a pending semantic request", async ({ page }) => {
  const staleQuery = "stale sampling query";
  const isStaleSearch = (request: Request) =>
    request.url().endsWith("/ai/search/hybrid") && request.postDataJSON()?.query === staleQuery;
  await page.route(hybridEndpoint, async route => {
    if (isStaleSearch(route.request())) return;
    expect(route.request().postDataJSON().query).toBe(query);
    await route.fulfill({ json: { mode: "hybrid", items: [hybridItem("Current study notes")] } });
  });

  const { palette, semantic, input } = await openSearch(page, true);
  await semantic.click();
  const staleRequest = page.waitForRequest(isStaleSearch);
  await input.fill(staleQuery);
  await staleRequest;
  const canceled = page.waitForEvent("requestfailed", isStaleSearch);
  await input.fill(query);
  await canceled;
  const result = palette.getByRole("option", { name: /Current study notes/ });
  await expect(result.getByText("Hybrid", { exact: true })).toBeVisible();
  await expect(result.getByText("Page 4", { exact: true })).toBeVisible();
  await expect(result).toContainText("The distribution of a sample statistic.");
});

test("switching accounts clears prior semantic results and cancels pending requests", async ({ page }) => {
  const pendingQuery = "alice pending query";
  const bobQuery = "bob sampling query";
  const isAlicePending = (request: Request) =>
    request.url().endsWith("/ai/search/hybrid") &&
    request.headers().authorization === "Bearer alice" &&
    request.postDataJSON()?.query === pendingQuery;
  await page.route(hybridEndpoint, async route => {
    const request = route.request();
    if (isAlicePending(request)) return;
    const isBob = request.headers().authorization === "Bearer bob";
    expect(request.headers().authorization).toBe(isBob ? "Bearer bob" : "Bearer alice");
    expect(request.postDataJSON().query).toBe(isBob ? bobQuery : query);
    const title = isBob ? "Bob study notes" : "Alice study notes";
    await route.fulfill({ json: { mode: "hybrid", items: [hybridItem(title)] } });
  });
  await page.route(keywordEndpoint, route => route.fulfill({ json: { data: [] } }));

  const { palette, semantic, input } = await openSearch(page, true);
  await semantic.click();
  await input.fill(query);
  const aliceResult = palette.getByRole("option", { name: /Alice study notes/ });
  await expect(aliceResult).toBeVisible();
  const pending = page.waitForRequest(isAlicePending);
  await input.fill(pendingQuery);
  await pending;
  const canceled = page.waitForEvent("requestfailed", isAlicePending);
  await page.evaluate(() => window.dispatchEvent(new Event("fixture-switch-account")));
  await canceled;
  await expect(aliceResult).toHaveCount(0);
  await expect(semantic).toHaveAttribute("aria-pressed", "false");
  await expect(input).toHaveValue("");
  await semantic.click();
  await input.fill(bobQuery);
  await expect(palette.getByRole("option", { name: /Bob study notes/ })).toBeVisible();
});
