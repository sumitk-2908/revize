import { test, expect } from "@playwright/test";

// Exercise the mocked PostgREST routes even in production PWA builds.
test.use({ serviceWorkers: "block" });

const thread = {
  id: "40000000-0000-4000-8000-000000000001",
  subject_id: 1,
  module_number: 2,
  document_id: 9,
  document_title: "Trees",
  document_slug: "trees",
  document_category: "notes",
  page_number: 12,
  author_id: "student",
  author_name: "Sam",
  created_at: "2026-10-01T12:00:00Z",
  post_type: "question",
  title: "How do rotations work?",
  body: "**Example** $x^2$\n\n```js\nconst count = 4;\n```",
  accepted_reply_id: "answer",
  is_pinned: false,
  reply_count: 1,
  vote_count: 4,
  has_voted: false,
  can_moderate: false,
};
test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/**", (route) => {
    const url = new URL(route.request().url());
    const table = url.pathname.split("/").at(-1);
    if (table === "subjects")
      return route.fulfill({
        json: [
          {
            id: 1,
            name: "Data Structures",
            slug: "data-structures",
            is_non_module: false,
          },
          { id: 2, name: "Calculus", slug: "calculus", is_non_module: true },
        ],
      });
    if (table === "modules")
      return route.fulfill({
        json: [{ id: 3, module_number: 2, name: "Trees" }],
      });
    if (table === "discussion_thread_list")
      return route.fulfill({
        json:
          url.searchParams.get("subject_id") === "eq.2" ||
          url.searchParams.get("reply_count")
            ? []
            : [thread],
      });
    if (table === "discussion_reply_list")
      return route.fulfill({
        json:
          url.searchParams.get("id") === "eq.answer"
            ? [
                {
                  thread_id: thread.id,
                  author_id: "other",
                  author_name: "Robin",
                  created_at: thread.created_at,
                  vote_count: 0,
                  has_voted: false,
                  id: "answer",
                  body: "Rotate the subtree first.",
                },
              ]
            : [],
      });
    return route.fulfill({ json: [] });
  });
});
test("posting a question from a filtered file sends the page and course only on submit", async ({
  page,
}) => {
  const user = {
    id: "student",
    email: "sam@example.invalid",
    email_confirmed_at: "2026-01-01",
    user_metadata: {},
    app_metadata: {},
  };
  const payload = Buffer.from(
    JSON.stringify({
      sub: user.id,
      aal: "aal1",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString("base64url");
  await page.route("**/auth/v1/**", (route) =>
    route.fulfill({
      json: {
        user,
        access_token: "e30." + payload + ".dGVzdA",
        refresh_token: "test",
        expires_in: 3600,
        token_type: "bearer",
      },
    }),
  );
  await page.route("**/rest/v1/profiles?**", (r) =>
    r.fulfill({ json: { full_name: "Sam" } }),
  );
  await page.route("**/rest/v1/user_roles?**", (r) =>
    r.fulfill({ json: { role: "student" } }),
  );
  await page.route("**/rest/v1/documents?**", (r) =>
    r.fulfill({
      json: [
        {
          id: 9,
          title: "Trees",
          module_id: 2,
          page_count: 20,
          file_url: "https://example.invalid/trees.pdf",
        },
      ],
    }),
  );
  const posts: unknown[] = [];
  await page.route("**/rest/v1/rpc/create_discussion_thread", (r) => {
    posts.push(r.request().postDataJSON());
    return r.fulfill({ json: thread.id });
  });
  await page.goto(
    "/discussions?subject=data-structures&module=2&file=9&page=12",
  );
  const create = page.getByRole("button", { name: "New Post" });
  await create.click();
  await page.getByPlaceholder("Email Address").fill(user.email);
  await page.getByPlaceholder("Password", { exact: true }).fill("fixture-only");
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await expect(page.getByText("Join the discussion")).toBeHidden();
  await create.click();
  const form = page.getByRole("dialog", { name: "New post" });
  await expect(form.getByRole("button", { name: /^(question|discussion)$/i })).toHaveCount(0);
  await expect(form.getByLabel("Page")).toHaveValue("12");
  await form.getByLabel("Title").fill("How do rotations work?");
  await form.getByLabel("Body").fill("Explain **rotations**");
  await form.getByRole("button", { name: "Preview" }).click();
  await expect(form.locator("strong")).toHaveText("rotations");
  expect(posts).toHaveLength(0);
  await form.getByRole("button", { name: "Create post" }).click();
  await expect(page).toHaveURL(/thread=40000000/);
  expect(posts).toEqual([
    {
      p_subject_id: 1,
      p_module_number: 2,
      p_document_id: 9,
      p_page_number: 12,
      p_title: thread.title,
      p_body: "Explain **rotations**",
      p_post_type: "question",
    },
  ]);
  const actions: unknown[] = [];
  await page.route("**/rest/v1/rpc/*", (route) => {
    actions.push([
      route.request().url().split("/").at(-1),
      route.request().postDataJSON(),
    ]);
    return route.fulfill({ json: true });
  });
  await page.getByRole("button", { name: "Unaccept" }).click();
  await page
    .getByRole("article")
    .last()
    .getByRole("button", { name: "Upvote" })
    .click();
  await page
    .getByRole("textbox", { name: "Reply", exact: true })
    .fill("Thanks!");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Reply posted")).toBeAttached();
  expect(actions).toEqual([
    ["set_discussion_answer", { p_thread_id: thread.id, p_reply_id: null }],
    ["toggle_discussion_vote", { p_thread_id: null, p_reply_id: "answer" }],
    ["create_discussion_reply", { p_thread_id: thread.id, p_body: "Thanks!" }],
  ]);
});
test("public course workspace renders linked material, math, code, and a single accepted answer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/discussions?subject=data-structures");
  await expect(page.getByRole("heading", { name: thread.title })).toBeVisible();
  await expect(page.locator(".katex")).toBeVisible();
  await expect(page.locator(".hljs-keyword")).toHaveText("const");
  await expect(page.getByText("Rotate the subtree first.")).toHaveCount(1);
  await expect(
    page.getByRole("link", { name: /Open in Viewer/ }),
  ).toHaveAttribute("href", "/subject/data-structures/module-2/trees#page=12");
  await page.getByRole("button", { name: "Unanswered" }).click();
  await expect(page.getByText("No posts here yet.")).toBeVisible();
  await expect(page).toHaveURL(/status=unanswered/);
  await page.getByRole("button", { name: "New Post" }).click();
  await expect(page.getByText("Join the discussion").first()).toBeVisible();
});
test("mobile list and detail preserve filters on back, switching course clears the selection", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/discussions?subject=data-structures&module=2&file=9");
  const card = page.getByRole("button", { name: /How do rotations/ });
  await card.click();
  await expect(page.getByRole("heading", { name: thread.title })).toBeVisible();
  await expect(card).toBeHidden();
  await page.getByRole("button", { name: "Discussions", exact: true }).click();
  await expect(card).toBeVisible();
  await expect(page).toHaveURL(/module=2&file=9$/);
  await page.locator("#filter-course").click();
  await page.getByRole("option", { name: "Calculus" }).click();
  await expect(page).toHaveURL(/discussions\?subject=calculus$/);
  await expect(page.getByText("No posts here yet.")).toBeVisible();
});
