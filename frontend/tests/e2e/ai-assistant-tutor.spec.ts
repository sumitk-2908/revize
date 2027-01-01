import { expect, test } from "@playwright/test";

const practiceId = "104170fd-0152-4c45-957b-6ae7524efd03";
const evidence = {
  cited: [1],
  sources: [{ n: 1, page: 4, excerpt: "The sum divided by the count gives the mean.", mode: "keyword" }],
  remaining: 4,
};
const explanation = {
  ...evidence,
  explanation: "The mean is the sum divided by the count.",
  key_takeaways: ["Count each value."],
  example: "The mean of 4 and 8 is 6.",
  common_pitfall: "The median uses position instead.",
};

test.use({ viewport: { width: 360, height: 740 } });

test.beforeEach(async ({ page }) => {
  await page.route("https://test.supabase.invalid/**", route => route.fulfill({
    json: route.request().url().includes("document_ai_content") ? [] : { full_name: "Test" },
  }));
  await page.route("**/api/v1/ai/quota", route => route.fulfill({ json: { remaining: 4, limit: 5 } }));
  await page.route("**/api/v1/ai/status", route => route.fulfill({
    json: { chat: false, tutor: true, grading: true, sarvam_tasks: ["tutor_explain"] },
  }));
});

test("guest can open Study AI and only an explicit signed-in submit requests an explanation", async ({ page }) => {
  let requests = 0;
  await page.route("**/tutor/explain", async route => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({
      request_id: expect.stringMatching(/^[\da-f-]{36}$/),
      concept: "Mean",
      level: "undergrad",
    });
    await route.fulfill({ json: explanation });
  });
  await page.goto("/");
  await expect(page.getByText("Sign in to use Study AI.")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Alice" }).click();
  await expect(page.getByRole("tab")).toHaveCount(0);
  await page.getByLabel("Concept or excerpt").fill("Mean");
  await page.getByRole("button", { name: "Data retention and privacy details" }).click();
  await expect(page.getByText(/Sarvam AI processes your question/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Explanation level")).toHaveCount(0);
  await expect(page.getByText(/^Reading:/)).toHaveCount(0);
  expect(requests).toBe(0);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Illustrative example")).toBeVisible();
  await page.getByText("Source 1 · Page 4").click();
  await expect(page.getByText(evidence.sources[0].excerpt)).toBeVisible();
  await expect(page.getByText("4/5 left", { exact: true })).toBeVisible();
  const fitsViewport = await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth);
  expect(fitsViewport).toBe(true);
});

test("practice hides solutions and grading requests the original prompt by index", async ({ page }) => {
  const shortPrompt = "How do you find the mean?";
  const longPrompt = "Explain when the mean can be misleading.";
  const shortResponse = "Add the values and divide by the number of values.";
  const longResponse = "An outlier can pull the mean away from most values.";
  const gradeRequests: number[] = [];
  await page.route("**/tutor/practice", async route => {
    expect(route.request().postDataJSON()).toEqual({
      request_id: expect.any(String),
      topic: "Mean",
    });
    await route.fulfill({ json: {
      ...evidence,
      practice_id: practiceId,
      difficulty: "medium",
      topic_focus: "Mean",
      questions: [
        {
          type: "mcq",
          question: "What is the mean of 2 and 4?",
          options: ["2", "3", "4"],
          correct_index: 1,
          explanation: "Add the values and divide by two.",
        },
        { type: "short_answer", prompt: shortPrompt, item_index: 0 },
        { type: "long_answer", prompt: longPrompt, item_index: 1 },
      ],
    } });
  });
  await page.route("**/tutor/grade", async route => {
    const body = route.request().postDataJSON();
    const itemIndex = gradeRequests.length === 0 ? 1 : 0;
    expect(body).toEqual({
      request_id: expect.any(String),
      answer: itemIndex === 1 ? longResponse : shortResponse,
      practice_id: practiceId,
      item_index: itemIndex,
    });
    gradeRequests.push(body.item_index);
    if (gradeRequests.length === 1) {
      await route.fulfill({ status: 404, json: { detail: "Practice unavailable or expired." } });
      return;
    }
    await route.fulfill({ json: {
      ...evidence,
      score: 10,
      verdict: "correct",
      strengths: ["Both steps are present."],
      missing_points: [],
      feedback: "You described both steps.",
      model_answer: "Divide the sum by the number of values.",
    } });
  });
  await page.goto("/");
  await expect(page.getByText("Sign in to use Study AI.")).toBeVisible();
  await page.getByRole("button", { name: "Alice" }).click();
  await page.getByRole("button", { name: "Choose mode" }).click();
  await page.getByRole("menuitem", { name: "Practice", exact: true }).click();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByLabel("Topic", { exact: true }).fill("Mean");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("What is the mean of 2 and 4?")).toBeVisible();
  await expect(page.getByText("Add the values and divide by two.")).toBeHidden();
  await expect(page.getByText("Divide the sum by the number of values.")).toBeHidden();
  await page.getByRole("radio", { name: "3", exact: true }).check();
  await expect(page.getByText("Correct answer: 3")).toBeVisible();

  const longAnswer = page.getByRole("group", { name: longPrompt });
  const shortAnswer = page.getByRole("group", { name: shortPrompt });
  await expect(longAnswer.getByRole("button", { name: "Submit answer" })).toBeDisabled();
  await longAnswer.getByRole("textbox", { name: "Your answer" }).fill(longResponse);
  expect(gradeRequests).toEqual([]);
  await longAnswer.getByRole("button", { name: "Submit answer" }).click();
  await expect(longAnswer.getByRole("alert")).toContainText(/no longer available for grading/);
  await expect(longAnswer.getByRole("textbox", { name: "Your answer" })).toHaveValue(longResponse);
  await expect(shortAnswer.getByRole("textbox", { name: "Your answer" })).toHaveValue("");

  await shortAnswer.getByRole("textbox", { name: "Your answer" }).fill(shortResponse);
  await shortAnswer.getByRole("button", { name: "Submit answer" }).click();
  await expect(shortAnswer.getByRole("heading", { name: "Practice feedback" })).toBeVisible();
  await expect(shortAnswer.getByText("10/10 · correct")).toBeVisible();
  await expect(shortAnswer.getByText("Both steps are present.")).toBeVisible();
  await expect(longAnswer.getByRole("heading", { name: "Practice feedback" })).toHaveCount(0);
  expect(gradeRequests).toEqual([1, 0]);
});

test("stops pending requests, clears another account's input, and handles insufficient evidence", async ({ page }) => {
  let requests = 0;
  await page.route("**/tutor/explain", async route => {
    requests++;
    if (requests <= 2) return;
    await route.fulfill({ status: 422, json: { detail: { code: "no_evidence" } } });
  });
  await page.goto("/");
  await expect(page.getByText("Sign in to use Study AI.")).toBeVisible();
  await page.getByRole("button", { name: "Alice" }).click();
  const concept = page.getByLabel("Concept or excerpt");
  await concept.fill("Private excerpt");
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => requests).toBe(1);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText("Request stopped.")).toBeVisible();
  await expect(concept).toHaveValue("Private excerpt");
  expect(requests).toBe(1);
  await page.getByRole("button", { name: "Send" }).click();
  await expect.poll(() => requests).toBe(2);
  await page.getByRole("button", { name: "Bob" }).click();
  await expect(concept).toHaveValue("");
  await concept.fill("Unrelated topic");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/aren’t enough matching passages/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Explanation", exact: true })).toHaveCount(0);
  expect(requests).toBe(3);
});

test.describe("mobile Study AI drawer", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("tapping plus opens the mode menu and allows selection", async ({ page }) => {
    await page.goto("/?drawer=1");
    await page.getByRole("button", { name: "Alice" }).tap();
    await page.getByRole("button", { name: "Open drawer" }).tap();
    const picker = page.getByRole("button", { name: "Choose mode" });
    await picker.tap();
    await expect(page.getByRole("menuitem", { name: "Explain" })).toBeVisible();
    await page.getByRole("menuitem", { name: "Practice" }).tap();
    await expect(page.getByLabel("Topic", { exact: true })).toBeVisible();
    await expect(picker).toHaveAttribute("aria-expanded", "false");
  });
});

test("mode picker and suggested questions share the composer and conversation", async ({ page }) => {
  let explanations = 0;
  await page.route("**/api/v1/ai/status", route => route.fulfill({
    json: { chat: true, tutor: true, grading: true, sarvam_tasks: ["rag_chat", "tutor_explain"] },
  }));
  await page.route("**/chat/sessions", route => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.route("**/tutor/explain", route => {
    explanations++;
    return route.fulfill({ json: explanation });
  });
  await page.goto("/?title=Linear%20approximation");
  await page.getByText("Alice").click();
  const suggestions = page.getByRole("group", { name: "Suggested questions" });
  await expect(suggestions.getByRole("button")).toHaveCount(3);
  await expect(page.getByRole("group", { name: "Start with this document" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New chat" })).toHaveCount(0);
  await expect(page.getByLabel("Question", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  const picker = page.getByRole("button", { name: "Choose mode" });
  await picker.click();
  await expect(page.getByRole("menuitem")).toHaveCount(2);
  await expect(page.getByRole("menuitem", { name: "Practice", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Explain", exact: true }).click();
  const first = suggestions.getByRole("button").first();
  await expect(first).toHaveAccessibleName(/^Ask What are the key points in Linear approximation/);
  await first.click();
  await expect(page.getByLabel("Question", { exact: true })).toHaveValue("What are the key points in Linear approximation, and which pages cover them?");
  await suggestions.getByRole("button", { name: /Show me a worked example of Linear approximation/ }).click();
  await expect(page.getByLabel("Concept or excerpt")).toHaveValue("Show me a worked example of Linear approximation");
  await suggestions.getByRole("button", { name: /Give me 2 MCQs and 1 short answer on Linear approximation and grade my written answer/ }).click();
  await expect(page.getByLabel("Topic", { exact: true })).toHaveValue(
    "Give me 2 MCQs and 1 short answer on Linear approximation and grade my written answer",
  );
  expect(explanations).toBe(0);
  await picker.click();
  await page.getByRole("menuitem", { name: "Explain", exact: true }).click();
  await page.getByLabel("Concept or excerpt").fill("Mean");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(suggestions).toBeHidden();
  await expect(page.getByLabel("Question", { exact: true })).toHaveValue("");
  await picker.click();
  await page.getByRole("menuitem", { name: "Practice", exact: true }).click();
  await page.getByLabel("Topic", { exact: true }).fill("Mean");
  await page.getByRole("button", { name: "Remove mode" }).click();
  await expect(page.getByLabel("Question", { exact: true })).toHaveValue("Mean");
  await expect(page.getByText("Illustrative example")).toBeVisible();
  await expect(page.getByText(/Sarvam AI processes excerpts/)).toHaveCount(1);
  await page.getByRole("button", {name: "New chat"}).click();
  await expect(suggestions).toBeVisible();
  await expect(page.getByRole("button", { name: "New chat" })).toHaveCount(0);
});
