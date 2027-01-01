import assert from "node:assert/strict";
import test from "node:test";
import { resolveSubjectDesign } from "../src/app/lib/subject-design.ts";

test("course names take precedence over generic terms and opaque IDs", () => {
  for (const [name, theme, icon] of [
    ["Computer Networks", "teal", "network"],
    ["Machine Learning Lab", "teal", "waypoints"],
    ["Data Structures and Algorithms", "teal", "workflow"],
    ["Digital Electronics", "sky", "circuit-board"],
    ["Communication Skills", "violet", "message-square"],
    ["Thermodynamics", "amber", "thermometer"],
    ["Engineering Mathematics II", "indigo", "calculator"],
    ["Collaboration", "teal", "book-open"],
  ]) {
    const design = resolveSubjectDesign({ slug: "cs101", name });
    assert.deepEqual([design.theme.key, design.iconKey], [theme, icon], name);
  }
});

test("slug aliases still work and invalid settings fall back independently", () => {
  const subject = { slug: "DBMS_lab", card_theme: "rose", card_icon: "obsolete" };
  const custom = resolveSubjectDesign(subject);
  assert.equal(custom.theme.key, "rose");
  assert.equal(custom.iconKey, "database");
  const reset = resolveSubjectDesign({ ...subject, card_theme: null, card_icon: "binary" });
  assert.equal(reset.theme.key, "teal");
  assert.equal(reset.iconKey, "binary");
});

test("saved layout, pattern, badge and span survive automatic styling", () => {
  const design = resolveSubjectDesign({
    slug: "physics", card_layout: "gradient", card_pattern: "grid",
    card_badge: " Core ", card_span: "wide",
  });
  assert.deepEqual(
    [design.layout, design.pattern, design.badge, design.span, design.iconKey],
    ["gradient", "grid", "Core", "wide", "atom"],
  );
});
