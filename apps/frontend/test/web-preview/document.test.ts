// SPDX-License-Identifier: MIT
/** apps/frontend/test/web-preview/document.test.ts — page of a previewed application: what it holds, what its scripts write and where the person goes all lead to its server, under the view. */
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import { addressesOf } from "../../src/features/web-preview/addresses";
import { showPage } from "../../src/features/web-preview/document";

const ROOT = `${location.origin}/webview/ID`;
const PAGE = `<!doctype html><html lang="fr"><head><title>Shop</title>
<meta http-equiv="content-security-policy" content="default-src 'none'"><meta name="referrer" content="unsafe-url">
<meta http-equiv="refresh" content="60; URL='/again'">
<script type="importmap">{"imports":{"lib":"/lib.js"},"scopes":{"/a/":{"b":"./b.js"}},"integrity":{"/lib.js":"sha256-x"}}</script>
<link rel="modulepreload" href="/s.js" integrity="sha256-x"><style>@import "/x.css";a{b:url(/c.png)}</style></head>
<body><noscript><p>No script here</p></noscript>
<img src="/a.png" srcset="/a.png 1x, /b.png 2x" referrerpolicy="origin"><p style="background:url(/d.png)"></p>
<template><img src="/late.png"></template>
<a id="next" href="/next">next</a><a id="tab" href="/tab" target="_blank">tab</a><a id="top" href="/top" target="_top">top</a>
<a id="mail" href="mailto:a@example.org">mail</a><a id="part" href="#part">part</a><a id="file" href="/f.csv" download="mine.csv">file</a>
<a id="named" href="/docs" target="docs">docs</a><a id="framed" href="/in" target="beside">in</a><iframe name="beside"></iframe>
<form id="plain" action="/send" target="_parent"><button id="send"></button><button id="other" formaction="/other"></button></form>
<script>T = "<noscript>said</noscript>"</script ><!-- <noscript> --!><b id="after">after</b></body></html>`;

const told = vi.spyOn(window, "postMessage").mockImplementation(() => undefined);
const asked = vi.fn<typeof fetch>();
const one = <T extends Element>(selector: string): T => document.querySelector<T>(selector)!;
/** As the browser reads it, which the script hides from the application. */
const raw = (el: Element, name: string): string | undefined => el.attributes.getNamedItem(name)?.value;
const turn = (ms = 0) => new Promise((done) => setTimeout(done, ms));

beforeAll(async () => {
  vi.stubGlobal("fetch", asked);
  const server = { base: "/webview/ID", port: 3000, refresh: "3; url=/later" };
  document.body.innerHTML = "<plaintext hidden></plaintext>";
  one("plaintext").textContent = `\uFEFF${PAGE}`;
  showPage(
    server,
    addressesOf(server, location, () => document.baseURI),
    { ready: Promise.resolve(), text: () => "{}" },
  );
  document.dispatchEvent(new Event("DOMContentLoaded"));
  await turn(5);
});
beforeEach(() => {
  told.mockClear();
  asked.mockReset().mockImplementation(() => Promise.resolve(new Response("content")));
});

it("the page is shown with everything it holds under the view, without the policies of its own origin", () => {
  expect(document.documentElement.lang).toBe("fr");
  expect(document.querySelector('[http-equiv="content-security-policy"], [name="referrer"]')).toBeNull();
  expect([...document.querySelectorAll('[http-equiv="refresh"]')].map((el) => raw(el, "content"))).toEqual([
    `3; url=${ROOT}/later`,
    `60; URL='${ROOT}/again'`,
  ]);
  const maps = document.querySelectorAll('script[type="importmap"]');
  expect([...maps].map((el) => JSON.parse(el.textContent) as unknown)).toEqual([
    {
      imports: { "/": "/webview/ID/", "/webview/ID/": "/webview/ID/", lib: `${ROOT}/lib.js` },
      scopes: { [`${ROOT}/a/`]: { b: `${ROOT}/b.js` } },
      integrity: { "/lib.js": "sha256-x" },
    },
  ]);
  expect(one("head").firstElementChild).toBe(maps[0]);
  const module = one("link");
  expect([raw(module, "href"), raw(module, "integrity")]).toEqual([`${ROOT}/s.js`, undefined]);
  expect(one("style").textContent.trim()).toBe(`@import "${ROOT}/x.css";a{b:url(${ROOT}/c.png)}`);
  const image = one("img");
  expect(["src", "srcset", "referrerpolicy"].map((name) => raw(image, name))).toEqual([
    `${ROOT}/a.png`,
    `${ROOT}/a.png 1x, ${ROOT}/b.png 2x`,
    undefined,
  ]);
  expect(raw(one("p[style]"), "style")).toBe(`background:url(${ROOT}/d.png)`);
  expect(raw(one<HTMLTemplateElement>("template").content.querySelector("img")!, "src")).toBe(
    `${ROOT}/late.png`,
  );
  expect(document.body.textContent).not.toContain("No script here");
  // A script and a comment may speak of it.
  expect([one("body script").textContent, one("#after").textContent]).toEqual([
    'T = "<noscript>said</noscript>"',
    "after",
  ]);
});

it("addresses written by the scripts lead to the server, and read as they were written", () => {
  const image = document.createElement("img");
  image.src = "/x.png";
  expect([raw(image, "src"), image.src, image.getAttribute("src")]).toEqual([
    `${ROOT}/x.png`,
    `${location.origin}/x.png`,
    "/x.png",
  ]);
  image.setAttribute("srcset", "/x.png 2x");
  expect([raw(image, "srcset"), image.getAttribute("srcset")]).toEqual([`${ROOT}/x.png 2x`, "/x.png 2x"]);
  image.setAttribute("referrerpolicy", "unsafe-url");
  image.referrerPolicy = "unsafe-url";
  expect(raw(image, "referrerpolicy")).toBeUndefined();
  for (const [tag, name] of [
    ["video", "src"],
    ["audio", "src"],
    ["source", "src"],
    ["track", "src"],
    ["script", "src"],
    ["input", "src"],
    ["embed", "src"],
    ["iframe", "src"],
    ["link", "href"],
    ["object", "data"],
  ] as const) {
    const el = document.createElement(tag);
    Reflect.set(el, name, "/y");
    expect(raw(el, name), `${tag}.${name}`).toBe(`${ROOT}/y`);
    // Emptied to stop it: not the address of the page.
    Reflect.set(el, name, "");
    expect(raw(el, name), `${tag}.${name}`).toBe("");
  }
  const film = document.createElement("video");
  film.setAttribute("poster", "/y");
  expect([raw(film, "poster"), film.getAttribute("poster")]).toEqual([`${ROOT}/y`, "/y"]);
  const elsewhere = document.createElement("img");
  elsewhere.src = "https://example.org/z.png";
  expect(raw(elsewhere, "src")).toBe("https://example.org/z.png");
});

it("so do the elements added as text, in the page or in a shadow, and the rules of style sheets", async () => {
  const box = document.createElement("div");
  document.body.append(box);
  const shadow = box.attachShadow({ mode: "open" });
  box.innerHTML = '<img src="/in.png">';
  shadow.innerHTML = '<img src="/shadow.png">';
  await turn();
  expect([raw(one("div img"), "src"), raw(shadow.querySelector("img")!, "src")]).toEqual([
    `${ROOT}/in.png`,
    `${ROOT}/shadow.png`,
  ]);
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("a{background:url(/r.png)}");
  sheet.insertRule("b{background:url(/i.png)}", 0);
  const addresses = [...sheet.cssRules].map((rule) => /url\("?([^")]*)/u.exec(rule.cssText)?.[1]);
  expect(addresses).toEqual([`${ROOT}/i.png`, `${ROOT}/r.png`]);
  box.remove();
});

it("a symbol of another file is taken from a copy of the page, asked for once", async () => {
  const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  drawing.innerHTML = '<use href="/icons.svg#a"/><use href="/icons.svg#b"/><use href="#own"/>';
  document.body.append(drawing);
  await turn(5);
  const uses = [...drawing.querySelectorAll("use")];
  expect(asked.mock.calls).toEqual([[`${ROOT}/icons.svg`]]);
  expect(uses.map((el) => raw(el, "href")?.replace(/^blob:[^#]+/u, "copy"))).toEqual([
    "copy#a",
    "copy#b",
    "#own",
  ]);
  expect(uses.map((el) => el.getAttribute("href"))).toEqual(["/icons.svg#a", "/icons.svg#b", "#own"]);
  drawing.remove();
});

/** Where a click leads, once the application and the script have had their say. */
async function follow(selector: string, o: MouseEventInit = {}) {
  const el = one<HTMLElement>(selector);
  let went: (string | undefined)[] | null = null;
  const last = (e: Event): void => {
    if (!e.defaultPrevented) went = [raw(el, "href"), raw(el, "target")];
    e.preventDefault();
  };
  window.addEventListener("click", last);
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, ...o }));
  window.removeEventListener("click", last);
  await turn(5);
  return { went, told: told.mock.calls.map(([message]) => message as unknown) };
}

it("a link stays in the frame, under the view, and the application finds it as it was", async () => {
  expect(await follow("#next")).toEqual({ went: [`${ROOT}/next`, undefined], told: [] });
  expect(await follow("#top")).toEqual({ went: [`${ROOT}/top`, "_self"], told: [] });
  expect([raw(one("#next"), "href"), raw(one("#top"), "target")]).toEqual(["/next", "_top"]);
  expect(await follow("#part")).toEqual({ went: ["#part", undefined], told: [] });
  // Chrome would leave the page for an address it may not open from here.
  expect(await follow("#mail")).toEqual({ went: null, told: [] });
});

it("another tab is asked of Elpis, for the address the application knows", async () => {
  const tab = { went: null, told: [{ open: `${location.origin}/tab` }] };
  expect(await follow("#tab")).toEqual(tab);
  told.mockClear();
  expect(await follow("#next", { ctrlKey: true })).toEqual({
    went: null,
    told: [{ open: `${location.origin}/next` }],
  });
  told.mockClear();
  // A name of no frame, as `docs`, is one more tab.
  expect(await follow("#named")).toEqual({ went: null, told: [{ open: `${location.origin}/docs` }] });
  told.mockClear();
  expect(await follow("#framed")).toEqual({ went: [`${ROOT}/in`, "beside"], told: [] });
  expect(window.open("/popup")).toBeNull();
  expect(told.mock.calls).toEqual([[{ open: `${location.origin}/popup` }, location.origin]]);
});

it("a file is saved under its name, from the server", async () => {
  const saved: (string | undefined)[][] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: Element) {
    saved.push([raw(this, "href")?.split(":")[0], raw(this, "download")]);
  });
  expect((await follow("#file")).went).toBeNull();
  expect([asked.mock.calls, saved]).toEqual([[[`${ROOT}/f.csv`]], [["blob", "mine.csv"]]]);
  click.mockRestore();
});

it("a form is sent to the server, where its button says, even when the application stops the event", async () => {
  const form = one<HTMLFormElement>("#plain");
  const sent = (submitter: string): (string | undefined)[] => {
    let aim: (string | undefined)[] = [];
    const last = (e: Event): void => {
      aim = [raw(form, "action"), raw(form, "target"), raw(one("#other"), "formaction")];
      e.preventDefault();
    };
    window.addEventListener("submit", last, { once: true });
    form.dispatchEvent(
      new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: one(submitter) }),
    );
    return aim;
  };
  expect(sent("#send")).toEqual([`${ROOT}/send`, "_self", "/other"]);
  await turn();
  expect(sent("#other")).toEqual(["/send", "_self", `${ROOT}/other`]);
  await turn();
  let stopped: (string | undefined)[] = [];
  form.addEventListener(
    "submit",
    (e) => {
      e.stopPropagation();
      e.stopImmediatePropagation();
      stopped = [raw(form, "action"), raw(form, "target")];
      e.preventDefault();
    },
    { once: true },
  );
  sent("#send");
  expect(stopped).toEqual([`${ROOT}/send`, "_self"]);
  await turn();
  expect([raw(form, "action"), raw(form, "target"), raw(one("#other"), "formaction")]).toEqual([
    "/send",
    "_parent",
    "/other",
  ]);
});

it("the frame tells its address and its title; a frame of the application gets the storage, another one does not", async () => {
  document.title = "Cart";
  await turn();
  expect(told.mock.calls).toEqual([[{ title: "Cart" }, location.origin]]);
  told.mockClear();
  history.pushState(null, "", "/cart?x=1#y");
  expect(told.mock.calls).toEqual([[{ page: "/cart?x=1#y", title: "Cart" }, location.origin]]);
  const answered = vi.fn();
  const ask = (data: unknown) =>
    window.dispatchEvent(
      new MessageEvent("message", { data, source: { postMessage: answered } as unknown as Window }),
    );
  ask({ kept: "", view: "/webview/OTHER" });
  ask({ kept: "" });
  expect(answered).not.toHaveBeenCalled();
  ask({ kept: "", view: "/webview/ID" });
  expect(answered.mock.calls).toEqual([["{}", { targetOrigin: "*" }]]);
});
