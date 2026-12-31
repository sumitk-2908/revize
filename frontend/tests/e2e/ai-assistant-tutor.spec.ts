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
      level: "exam_prep",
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
  await page.getByLabel("Explanation level").selectOption("exam_prep");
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
  let gradeRequests = 0;
  await page.route("**/tutor/practice", async route => {
    expect(route.request().postDataJSON()).toEqual({
      request_id: expect.any(String),
      difficulty: "medium",
      mcq_count: 1,
      short_answer_count: 1,
    });
    await route.fulfill({ json: {
      ...evidence,
      practice_id: practiceId,
      difficulty: "medium",
      topic_focus: "Mean",
      mcq_questions: [{
        question: "What is the mean of 2 and 4?",
        options: ["2", "3", "4"],
        correct_index: 1,
        explanation: "Add the values and divide by two.",
      }],
      short_answer_prompts: [{
        prompt: "How do you find the mean?",
        rubric_points: ["Divide by the number of values."],
        sample_answer: "Divide the sum by the number of values.",
      }],
    } });
  });
  await page.route("**/tutor/grade", async route => {
    gradeRequests++;
    const answer = "Add the values and divide by the number of values.";
    expect(route.request().postDataJSON()).toEqual(gradeRequests < 3
      ? { request_id: expect.any(String), answer, practice_id: practiceId, item_index: 0 }
      : {
          request_id: expect.any(String), answer, question: "Define the mean.",
          rubric_points: ["Sum the values.", "Divide by the count."],
      });
    if (gradeRequests === 2) {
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
  await page.getByRole("button", { name: "Practice", exact: true }).first().click();
  await page.getByRole("button", { name: "Practice · 3 Qs" }).click();
  await page.getByLabel("Whole document").check();
  await expect(page.getByLabel("Multiple-choice questions")).toHaveValue("2");
  await expect(page.getByLabel("Short-answer questions")).toHaveValue("1");
  await page.getByLabel("Multiple-choice questions").selectOption("0");
  await page.getByLabel("Short-answer questions").selectOption("0");
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByLabel("Multiple-choice questions").selectOption("1");
  await page.getByLabel("Short-answer questions").selectOption("1");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("What is the mean of 2 and 4?")).toBeVisible();
  await expect(page.getByText("Add the values and divide by two.")).toHaveCount(0);
  await expect(page.getByText("Divide the sum by the number of values.")).toHaveCount(0);
  await page.getByRole("radio", { name: "3", exact: true }).check();
  await expect(page.getByText("Correct answer: 3")).toBeVisible();
  await page.getByRole("button", { name: "Reveal sample answer" }).click();
  await expect(page.getByText("Divide the sum by the number of values.")).toBeVisible();
  await page.getByRole("button", { name: "Grade my answer" }).click();
  await expect(page.getByLabel("Your answer")).toBeFocused();
  await page.getByLabel("Your answer").fill("Add the values and divide by the number of values.");
  expect(gradeRequests).toBe(0);
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Practice feedback" })).toBeVisible();
  await expect(page.getByText("10/10 · correct")).toBeVisible();
  await expect(page.getByText("Both steps are present.")).toBeVisible();
  await page.getByRole("button", { name: "Grade my answer" }).click();
  await page.getByLabel("Your answer").fill("Add the values and divide by the number of values.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText(/This practice set is no longer available for grading/)).toBeVisible();
  await page.getByRole("button", { name: "Custom question" }).click();
  await page.getByText("Optional rubric").click();
  await page.getByRole("textbox", { name: "Custom question" }).fill("Define the mean.");
  await page.getByLabel("Rubric points").fill("Sum the values.\nDivide by the count.");
  await page.getByLabel("Your answer").fill("Add the values and divide by the number of values.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("heading", { name: "Practice feedback" })).toHaveCount(2);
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

test("all four modes share a composer and thread", async ({ page }) => {
  await page.route("**/api/v1/ai/status", route => route.fulfill({
    json: { chat: true, tutor: true, grading: true, sarvam_tasks: ["rag_chat", "tutor_explain"] },
  }));
  await page.route("**/chat/sessions", route => route.fulfill({ json: { items: [], next_cursor: null } }));
  await page.route("**/tutor/explain", route => route.fulfill({ json: explanation }));
  await page.goto("/");
  await page.getByText("Alice").click();
  const starters = page.locator('[aria-label="Start with this document"]');
  await expect(starters.getByRole("button")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "New chat" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Explain", exact: true })).toHaveCount(1);
  await starters.getByRole("button", { name: "Explain" }).click();
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByLabel("Concept or excerpt").fill("Mean");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(starters).toBeHidden();
  await expect(page.getByRole("button", { name: "Explain", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Practice this" }).click();
  await expect(page.getByLabel("Topic", { exact: true })).toHaveValue("Mean");
  await page.getByRole("button", { name: "Remove mode" }).click();
  await expect(page.getByLabel("Question", { exact: true })).toHaveValue("Mean");
  await expect(page.getByText("Illustrative example")).toBeVisible();
  await expect(page.getByText(/Sarvam AI processes excerpts/)).toHaveCount(1);
  await page.getByRole("button", {name: "New chat"}).click();
  await expect(starters).toBeVisible();
  await expect(page.getByRole("button", { name: "New chat" })).toHaveCount(0);
});
