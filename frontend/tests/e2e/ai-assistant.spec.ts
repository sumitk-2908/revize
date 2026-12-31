import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 360, height: 740 } });

test.beforeEach(async ({ page }) => {
  await page.route("https://test.supabase.invalid/**", route => route.fulfill({
    json: route.request().url().includes("document_ai_content") ? [] : { full_name: "Test" },
  }));
  await page.route("**/api/v1/ai/status", route => route.fulfill({ json: { chat: true, sarvam_tasks: ["rag_chat"] } }));
  await page.route("**/api/v1/ai/quota", route => route.fulfill({ json: { remaining: 4, limit: 5 } }));
  await page.route("**/chat/sessions", route => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.goto("/");
  await expect(page.getByRole("group", { name: "Suggested questions" })).toBeVisible();
});

test("guest sees chat suggestions and can reach protected tabs by keyboard", async ({ page }) => {
  await expect(page.getByText(/Sign in to use Study AI/)).toBeVisible();
  await page.getByText("Flashcards · Quiz").press("Enter");
  await page.getByRole("tab", { name: /Quiz/ }).click();
  await expect(page.getByText("Sign in to use the quiz")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("published summary remains in HTML and guest makes no private requests", async ({ page }) => {
  let reads = 0;
  page.on("request", request => {
    if (/\/ai\/(quota|documents\/7\/chat\/sessions)/.test(request.url())) reads++;
  });
  const response = await page.goto("/?summary=1");
  expect(await response?.text()).toContain("Published overview");
  await expect(page.getByRole("group", { name: "Suggested questions" })).toBeVisible();
  expect(reads).toBe(0);
  await page.getByText("Alice").click();
  await expect(page.getByRole("textbox")).toBeVisible();
  const suggestions = page.getByRole("group", { name: "Suggested questions" });
  await expect(suggestions.getByRole("button")).toHaveCount(2);
  await suggestions.getByRole("button", { name: /Explain the main ideas in this document/ }).click();
  await expect(page.getByLabel("Question", { exact: true })).toHaveValue("Explain the main ideas in this document");
  await expect(page.getByRole("button", { name: "Choose mode" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New chat" })).toHaveCount(0);
  await page.getByRole("button", { name: "Data retention and privacy details" }).click();
  await expect(page.getByText(/Sarvam AI processes your question/)).toBeVisible();
  await expect(page.getByText(/30 days of inactivity/)).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(0);
});

test("Ask works without persistent browser storage", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Storage disabled", "SecurityError"); },
    });
  });
  await page.reload();
  await page.getByText("Alice").click();
  await expect(page.getByText("4/5 left", { exact: true })).toBeVisible();
});

test("no automatic generation, linked evidence, deletion and account isolation", async ({ page }) => {
  let calls = 0;
  await page.route("**/chat/stream", route => {
    calls++;
    return route.fulfill({ contentType: "text/event-stream", body: [
      'event: sources\ndata: {"session_id":"s","turn_id":"t","sources":[{"n":1,"page":2,"excerpt":"Evidence here","mode":"keyword"}]}',
      'event: token\ndata: {"text":"Result [1] [9]"}',
      'event: done\ndata: {"turn_id":"t","message_id":"m","cited":[1],"unsupported":true,"remaining":4}',
    ].join("\n\n") + "\n\n" });
  });
  await page.getByText("Alice").click();
  await expect(page.getByText("4/5 left", { exact: true })).toBeVisible();
  await expect(page.getByText("No saved chats yet.")).toBeHidden();
  await page.getByRole("button", { name: "Saved chat history" }).click();
  await expect(page.getByText("No saved chats yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tab")).toHaveCount(0);
  expect(calls).toBe(0);
  await page.getByLabel("Question", { exact: true }).fill("Explain this");
  await page.getByRole("button", { name: "Send" }).click();
  await page.getByRole("link", { name: "Source 1, page 2" }).click();
  await expect(page.getByText("Evidence here")).toBeVisible();
  await expect(page.getByText("[9]")).toHaveCount(0);
  await page.route("**/chat/sessions/s", route => route.fulfill({ status: 204 }));
  await page.getByRole("button", { name: /Saved chat history/ }).click();
  await page.getByRole("menuitem", { name: "Delete chat" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete chat" }).click();
  await expect(page.getByText("Chat deleted.")).toBeVisible();
  await expect(page.getByText("Explain this")).toHaveCount(0);
  await page.getByRole("textbox").fill("Private draft");
  await page.getByText("Bob").click();
  await expect(page.getByRole("textbox")).toHaveValue("");
  await page.getByText("Sign out").click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  expect(calls).toBe(1);
});

test("Stop and retry require another explicit send, then handle quota rejection", async ({ page }) => {
  let calls = 0;
  await page.route("**/chat/stream", async route => {
    if (++calls === 1) return;
    await route.fulfill({ status: 429, json: {} });
  });
  await page.getByText("Alice").click();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await page.getByRole("textbox").fill("Explain");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => calls).toBe(1);
  await page.getByText("Stop", { exact: true }).click();
  await page.getByText("Retry", { exact: true }).click();
  await expect(page.getByRole("textbox")).toHaveValue("Explain");
  expect(calls).toBe(1);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/question limit has been reached/)).toBeVisible();
});
