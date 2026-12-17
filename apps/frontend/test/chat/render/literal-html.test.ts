// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/render/literal-html.test.ts — HTML typed in a user message is shown as text, never interpreted. */
import { createApp, h } from "vue";
import type { App } from "vue";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import MarkdownContent from "../../../src/components/chat/MarkdownContent.vue";
import { markdownEngine } from "../../../src/features/chat/render/instance";
import type { MarkdownEngine } from "../../../src/features/chat/render/markdown";

vi.mock("../../../src/platform/vendor", () => ({
  ensureVendor: () => Promise.reject(new Error("vendor not loaded in tests")),
}));

let engine: MarkdownEngine;
let app: App | null = null;

beforeAll(() => {
  engine = markdownEngine();
});

afterEach(() => {
  engine.clearMarkdownCache();
  app?.unmount();
  app = null;
  document.body.innerHTML = "";
});

function parse(html: string): DocumentFragment {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return tpl.content;
}

describe("literal HTML in the markdown engine", () => {
  it.each([
    ["inline tag", "a <b>bold</b> word", "<b>bold</b>", "b"],
    ["block tag", "<div>block</div>\n\nnext", "<div>block</div>", "div"],
    ["nested in a list", "- item <i>x</i>", "<i>x</i>", "i"],
    ["comment", "<!-- note -->", "<!-- note -->", ""],
    ["script", "<script>alert(1)</script>", "<script>alert(1)</script>", "script"],
    ["image handler", '<img src=x onerror="alert(1)">', '<img src=x onerror="alert(1)">', "img"],
  ])("%s: kept as visible text, no element created", (_name, source, visible, tag) => {
    const fragment = parse(engine.renderMarkdown(source, true));
    expect(fragment.textContent).toContain(visible);
    if (tag) expect(fragment.querySelector(tag)).toBeNull();
  });

  it.each([
    ["top level", "<div>block</div>\n\nnext", "<div>block</div>"],
    ["blockquote", "> <div>quoted</div>", "<div>quoted</div>"],
    ["loose list item", "- a\n\n- <div>x</div>", "<div>x</div>"],
  ])("a block of HTML keeps its paragraph (%s)", (_name, source, visible) => {
    const paragraphs = [...parse(engine.renderMarkdown(source, true)).querySelectorAll("p")];
    expect(paragraphs.some((p) => p.textContent?.trim() === visible)).toBe(true);
  });

  it("a block of HTML in a tight list item gets no paragraph", () => {
    const item = parse(engine.renderMarkdown("- <div>x</div>\n- y", true)).querySelector("li");
    expect(item?.querySelector("p")).toBeNull();
    expect(item?.textContent).toBe("<div>x</div>");
  });

  it("a block of HTML after text in a tight list item keeps its line break", () => {
    const item = parse(engine.renderMarkdown("- a\n  <div>x</div>\n- b", true)).querySelector("li");
    expect(item?.textContent).toBe("a\n<div>x</div>");
  });

  it.each(["pre", "code", "kbd", "script"])("text after an inline <%s> tag stays text", (tag) => {
    const html = engine.renderMarkdown(`a <${tag}> b <img/src=x> c`, true);
    expect(html).toContain("&lt;img/src=x&gt;");
    expect(parse(html).querySelector("img")).toBeNull();
  });

  it("markdown still applies around the escaped HTML", () => {
    const fragment = parse(engine.renderMarkdown("**strong** and <u>tag</u>", true));
    expect(fragment.querySelector("strong")?.textContent).toBe("strong");
    expect(fragment.querySelector("u")).toBeNull();
    expect(fragment.textContent).toContain("<u>tag</u>");
  });

  it("HTML inside a code span or a fence stays code", () => {
    const fragment = parse(engine.renderMarkdown("`<b>x</b>`\n\n```html\n<p>y</p>\n```", true));
    expect(fragment.querySelector("code")?.textContent).toBe("<b>x</b>");
    expect(fragment.querySelector("p p")).toBeNull();
    expect(fragment.textContent).toContain("<p>y</p>");
  });

  it("the literal and the interpreted renderings never share a cache entry", () => {
    const source = "x <b>y</b>";
    const literal = engine.renderMarkdown(source, true);
    const interpreted = engine.renderMarkdown(source);
    expect(parse(interpreted).querySelector("b")?.textContent).toBe("y");
    expect(parse(literal).querySelector("b")).toBeNull();
    expect(engine.renderMarkdown(source, true)).toBe(literal);
    expect(engine.renderMarkdown(source)).toBe(interpreted);
  });

  it("search highlighting keeps the HTML literal", () => {
    const fragment = parse(engine.renderMarkdownHighlight("find <b>me</b>", "me", true));
    expect(fragment.querySelector("b")).toBeNull();
    expect(fragment.querySelector("mark")?.textContent).toBe("me");
  });
});

describe("MarkdownContent", () => {
  function mount(role: string, content: string): HTMLElement {
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp({ render: () => h(MarkdownContent, { msg: { role, content } }) });
    app.mount(host);
    return host;
  }

  it("a user message shows its HTML as typed", () => {
    const host = mount("user", "hello <b>world</b>");
    expect(host.querySelector("b")).toBeNull();
    expect(host.textContent).toContain("<b>world</b>");
  });

  it("an assistant message still renders its HTML", () => {
    const host = mount("assistant", "hello <b>world</b>");
    expect(host.querySelector("b")?.textContent).toBe("world");
  });
});
