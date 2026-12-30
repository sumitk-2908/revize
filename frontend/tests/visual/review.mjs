import { chromium, expect } from "@playwright/test";
import { mkdir, readFile, writeFile, access } from "node:fs/promises";
import { resolve } from "node:path";
import { difference } from "./difference.mjs";

// Standalone Playwright, deliberately independent of the E2E account seeder.
const guest = process.argv.includes("--guest");
const roles = guest ? ["guest"] : ["student", "admin"];
const sites = {
  before: new URL(process.env.UI_BEFORE || "https://revize-staging.vercel.app")
    .origin,
  after: new URL(process.env.UI_AFTER || "http://localhost:3000").origin,
};
const sizes = [
  [320, 700],
  [390, 844],
  [768, 1024],
  [1280, 800],
  [1440, 900],
];
const root = resolve("artifacts/ui-review");
const output = root + (guest ? "/phase-1-guest" : "/phase-1");
const state = (site, role) => root + "/auth/" + site + "-" + role + ".json";
const rows = [];
const issues = [];

async function capture(browser, site, role, width, height, theme) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: theme,
    storageState: guest ? undefined : state(site, role),
    serviceWorkers: "block",
  });
  try {
    await context.addInitScript((value) => {
      // Do not let the PWA try to register a worker in this read-only context.
      delete Navigator.prototype.serviceWorker;
      localStorage.setItem("theme", value);
      localStorage.setItem(
        "portal_discovery_state",
        JSON.stringify({
          command_palette: true,
          upload_button: true,
          bookmark_button: true,
        }),
      );
    }, theme);
    await context.route("**/*", (route) => {
      const request = route.request();
      // The admin dashboard reads aggregates via a POST-only Supabase RPC.
      const stats =
        request.method() === "POST" &&
        new URL(request.url()).pathname ===
          "/rest/v1/rpc/get_admin_analytics_stats";
      return stats || ["GET", "HEAD", "OPTIONS"].includes(request.method())
        ? route.continue()
        : route.abort();
    });
    // Local CI builds have no catalogue. Avoid retries against placeholder hosts.
    if (
      guest &&
      ["localhost", "127.0.0.1"].includes(new URL(sites[site]).hostname)
    ) {
      await context.route("https://ci-placeholder.supabase.co/**", (route) =>
        route.fulfill({ json: [] }),
      );
      await context.route("https://ci-placeholder.invalid/**", (route) =>
        route.fulfill({ json: {} }),
      );
    }
    const page = await context.newPage();
    page.on("pageerror", (error) =>
      console.warn("Page error:", error.message.slice(0, 150)),
    );
    page.on("requestfailed", (request) => {
      if (request.resourceType() === "script")
        console.warn("Script failed:", new URL(request.url()).pathname);
    });
    page.setDefaultTimeout(15000);
    const origin = sites[site];
    const key = [role, width, theme].join("-");
    const check = (ok, message) => {
      if (site === "after" && !ok) issues.push(key + " " + message);
    };
    async function shot(name, path = "/") {
      const file = key + "-" + name + ".png";
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all(
          [...document.images]
            .filter((img) => img.complete)
            .map((img) => img.decode().catch(() => {})),
        );
      });
      check(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
        name + " overflows",
      );
      await page.screenshot({
        path: output + "/" + site + "/" + file,
        animations: "disabled",
        fullPage: [
          "home",
          "analytics",
          "inbox",
          "subjects",
          "dashboard",
        ].includes(name),
        style: "nextjs-portal { display: none !important }",
      });
      if (site === "after") {
        const percent = await difference(output, file);
        rows.push({ role, width, height, theme, name, path, file, percent });
      }
    }
    async function visit(path, heading) {
      const response = await page.goto(origin + path, {
        waitUntil: "load",
        timeout: 120000,
      });
      if (!response?.ok())
        throw Error("HTTP " + response?.status() + " on " + path);
      await page
        .getByRole("heading", { name: heading, exact: true })
        .first()
        .waitFor();
      // PageEnter starts transparent in SSR. Wait for hydration and its Framer animation.
      await expect(page.locator("#main-content > div").first()).toHaveCSS(
        "opacity",
        "1",
        { timeout: 30000 },
      );
      await page
        .locator('main .animate-pulse, main [aria-label^="Loading"]')
        .first()
        .waitFor({ state: "hidden" });
      await expect(page).toHaveURL(origin + path);
      await page.waitForFunction(
        (dark) => document.documentElement.classList.contains("dark") === dark,
        theme === "dark",
      );
      check((await page.locator("main").count()) === 1, path + " main count");
      check(
        (await page
          .locator("html")
          .evaluate((el) => getComputedStyle(el).colorScheme)) === theme,
        path + " color scheme",
      );
    }
    async function close() {
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").first().waitFor({ state: "hidden" });
    }
    await visit("/", guest ? "Browse subjects" : "Subjects");
    if (guest) {
      // The auth skeleton and guest hero share a heading. The last CTA fades
      // in only after the skeleton has exited and the hero has expanded.
      await expect(page.getByRole("button", { name: "Join Revize" }).locator(".."))
        .toHaveCSS("opacity", "1");
      await page.waitForFunction(() => {
        const hero = document.querySelector("main h1")?.closest("section");
        const subjects = document.querySelector("#subjects");
        return hero && subjects && hero.getBoundingClientRect().bottom <= subjects.getBoundingClientRect().top + 1;
      });
    }
    if (!guest) {
      await page
        .locator('aside a[href="/profile"]')
        .waitFor({ state: "attached" });
      await expect(
        page.locator('aside a[href="/subject/admin/inbox"]'),
      ).toHaveCount(role === "admin" ? 1 : 0);
    }
    await shot("home");
    if (width < 1024) {
      check(
        await page
          .getByRole("link", { name: "Revize home", exact: true })
          .and(page.locator('header a[href="/"]'))
          .isVisible(),
        "home link",
      );
      const trigger = page.getByRole("button", {
        name: "Open more options menu",
      });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: "More options" });
      await dialog.waitFor();
      check(
        (await dialog.getByText("Upload", { exact: true }).count()) === 0,
        "duplicate Upload",
      );
      const labels = [
        "Recent uploads",
        "Continue studying",
        "Requests",
        "Analytics",
      ];
      if (role === "admin") labels.push("Approval inbox");
      if (!guest) labels.push("Sign out");
      for (const label of labels)
        check(
          await dialog.getByText(label, { exact: true }).isVisible(),
          "missing " + label,
        );
      await shot("more");
      await close();
      if (site === "after") await expect(trigger).toBeFocused();
    }
    await page.keyboard.press("Control+k");
    await page.getByRole("dialog", { name: "Command Palette" }).waitFor();
    await shot("palette");
    await close();
    if (!guest) {
      await page.getByRole("button", { name: "Upload a document" }).click();
      const subject = page.locator("#upload-subject");
      await subject.click();
      await subject.fill("Applied Mathematics");
      await page
        .getByRole("option", { name: /Applied Mathematics/i })
        .first()
        .click();
      await expect(subject).toHaveValue(/Applied Mathematics/i);
      const box = await page.getByRole("dialog").boundingBox();
      check(
        box && box.x >= 15 && box.x + box.width <= width - 15,
        "upload gutters",
      );
      check(
        await subject.evaluate((el) => el.scrollWidth <= el.clientWidth),
        "subject clipped",
      );
      check(
        await page.getByRole("button", { name: /^Publish/ }).isDisabled(),
        "empty publish enabled",
      );
      await shot("upload");
      await close();
    }
    const routes = [["analytics", "/analytics", "Analytics"]];
    if (role === "admin")
      routes.push(
        ["inbox", "/subject/admin/inbox", "Admin Moderation Hub"],
        ["subjects", "/subject/admin/subjects", "Content Management"],
        ["dashboard", "/portal-admin/analytics", "Analytics Dashboard"],
      );
    for (const [name, path, title] of routes) {
      await visit(path, title);
      if (["subjects", "analytics"].includes(name))
        check((await page.title()) === title + " | Revize", path + " title");
      await shot(name, path);
    }
  } finally {
    await context.close();
  }
}

for (const dir of ["before", "after", "diff", "../auth"])
  await mkdir(output + "/" + dir, { recursive: true });
const captureSites = process.argv.includes("--after-only")
  ? ["after"]
  : Object.keys(sites);
if (!guest)
  for (const site of captureSites)
    for (const role of roles) {
      await access(state(site, role)).catch(() => {
        throw Error(
          "Missing " +
            state(site, role) +
            ". See tests/visual/README.md or run with --guest.",
        );
      });
    }
for (const site of captureSites) {
  const browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
  });
  try {
    for (const role of roles)
      for (const [width, height] of sizes)
        for (const theme of ["light", "dark"]) {
          console.log(site, role, width, theme);
          await capture(browser, site, role, width, height, theme);
        }
  } finally {
    await browser.close();
  }
}
const html = await readFile(new URL("./report.html", import.meta.url), "utf8");
await writeFile(
  output + "/index.html",
  html.replace("/*DATA*/", () =>
    JSON.stringify({ rows, sites, issues }).replaceAll("<", "\\u003c"),
  ),
);
console.log(rows.length, "comparisons:", output + "/index.html");
if (issues.length) {
  console.error(issues.join("\n"));
  process.exitCode = 1;
}
