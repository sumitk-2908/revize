import { expect, test, type Page } from "@playwright/test";
import type { AiTriageStatus } from "../../src/app/lib/api/ai-content";

const artifactEndpoint = "**/api/v1/documents/7/ai-content";
const triageEndpoint = `${artifactEndpoint}/triage`;
const mfaError = "This action requires Authenticator MFA (AAL2). Please verify at /portal-admin.";

const pendingStatus: AiTriageStatus = {
    enabled: true,
    configured: true,
    has_text: true,
    partial: true,
    pages_total: 4,
    pages_with_text: 3,
    unreadable_pages: [2],
    ocr_confidence: null,
    index_status: "approval_required",
    source_current: null,
    duplicates: [{ id: 14, title: "Statistics module notes", reasons: ["Similar title", "Related extracted text"] }],
    suggestion: null,
};

async function openPanel(page: Page, account = "Verify admin MFA") {
    await page.goto("/?triage=1");
    await page.getByRole("button", { name: account }).click();
    await page.getByRole("button", { name: "Triage & Index" }).click();
    return page.getByRole("dialog", { name: "Triage & Index" });
}

test.beforeEach(async ({ page }) => {
    await page.route("https://test.supabase.invalid/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        const json = path.endsWith("/user_roles") ? { role: "admin" } : { full_name: "Test" };
        return route.fulfill({ json });
    });
});

test("triage reports an AAL2 requirement and exposes suggestions only after verification", async ({ page }) => {
    let status = pendingStatus;
    await page.route(triageEndpoint, async (route) => {
        const request = route.request();
        if (request.headers().authorization !== "Bearer admin-aal2") {
            await route.fulfill({ status: 403, json: { detail: mfaError } });
            return;
        }
        if (request.method() === "GET") {
            await route.fulfill({ json: status });
            return;
        }
        expect(request.method()).toBe("POST");
        expect(request.postDataJSON()).toEqual({
            client_request_id: expect.stringMatching(/^[\da-f-]{36}$/i),
        });
        status = {
            ...pendingStatus,
            suggestion: {
                suggested_subject: "Statistics",
                suggested_module: 12,
                suggested_category: "notes",
                suggested_tags: ["Sampling"],
                confidence: 0.81,
                reasoning: "The sampled pages describe sampling distributions.",
                model: "provider-returned-model",
                created_at: "2026-12-30T00:00:00Z",
                sampled: true,
            },
        };
        await route.fulfill({ json: { message: "Suggestions saved for review." } });
    });

    const dialog = await openPanel(page, "Alice");
    await expect(dialog.getByText(/Summary|Flashcards|Quiz|Generate draft/)).toHaveCount(0);
    await expect(dialog.getByRole("alert")).toHaveText(mfaError);
    await expect(dialog.getByRole("button", { name: "Generate suggestions" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Verify admin MFA" }).click();
    await page.getByRole("button", { name: "Triage & Index" }).click();
    await expect(dialog.getByText("3 of 4 pages with text · Partial extraction")).toBeVisible();
    await expect(dialog.getByText("Requires approval")).toBeVisible();
    await expect(dialog.getByText("Statistics module notes")).toBeVisible();
    await dialog.getByRole("button", { name: "Generate suggestions" }).click();
    await expect(dialog.getByText("provider-returned-model")).toBeVisible();
    await expect(dialog.getByText("Selected excerpts from current text")).toBeVisible();
    await expect(dialog.getByText("12", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Publish selected" })).toHaveCount(0);
});

test("missing text offers re-extraction and refreshes the triage status", async ({ page }) => {
    let hasText = false;
    await page.route(triageEndpoint, (route) => {
        expect(route.request().method()).toBe("GET");
        return route.fulfill({
            json: {
                ...pendingStatus,
                enabled: false,
                has_text: hasText,
                index_status: hasText ? "pending" : "missing_text",
                pages_with_text: hasText ? 3 : 0,
                unreadable_pages: hasText ? [2] : [1, 2, 3, 4],
            },
        });
    });
    await page.route(`${artifactEndpoint}/re-extract`, (route) => {
        expect(route.request().method()).toBe("POST");
        expect(route.request().postDataJSON()).toEqual({});
        hasText = true;
        return route.fulfill({ json: { message: "Text re-extracted." } });
    });

    const dialog = await openPanel(page);
    await expect(dialog.getByText("Missing extracted text", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Generate suggestions" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Re-extract text" }).click();
    await expect(dialog.getByRole("status")).toHaveText("Text re-extracted.");
    await expect(dialog.getByRole("button", { name: "Generate suggestions" })).toBeDisabled();
});
