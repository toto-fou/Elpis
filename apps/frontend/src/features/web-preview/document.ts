// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/web-preview/document.ts — page of a previewed application: read as text, shown with its addresses under the view, then followed as it changes, so that it runs as at the root of its server. */
import type { Addresses, PreviewedServer } from "./addresses";
import { built, readAsServer } from "./network";
import { parsedObject } from "./storage";

/** Attributes the browser loads an address from. */
const LOADED: Readonly<Record<string, readonly string[]>> = {
  AUDIO: ["src"],
  EMBED: ["src"],
  FRAME: ["src"],
  IFRAME: ["src"],
  IMG: ["src", "srcset"],
  INPUT: ["src"],
  LINK: ["href"],
  OBJECT: ["data"],
  SCRIPT: ["src"],
  SOURCE: ["src", "srcset"],
  TRACK: ["src"],
  VIDEO: ["src", "poster"],
  image: ["href", "xlink:href"],
};
const REFERRER = 'meta[name="referrer" i]';
const LOADERS = `${Object.keys(LOADED).join()},use,style,[style*="url("],[referrerpolicy],${REFERRER}`;
/** Fields that name no form and are in none. */
const FIELDS = ":is(button,fieldset,input,object,output,select,textarea):not([form],form *)";
/** Policies of the page itself, made for its own origin. */
const POLICIES = `meta[http-equiv="content-security-policy" i],${REFERRER}`;

/** What the page tells the page of Elpis around it (`wrapper.ts`). */
export interface PageMessage {
  /** Address shown, as the application knows it. */
  readonly page?: string;
  readonly title?: string;
  /** Address to open in another tab. */
  readonly open?: string;
  /** What the application stores; empty, asks for what was kept. */
  readonly kept?: string;
  /** Address of the view, which only its own pages know. */
  readonly view?: string;
}

/** Only Elpis receives it: a frame of the application itself has a parent without an origin. */
export function tell(message: PageMessage): void {
  parent.postMessage(message, message.kept === "" ? "*" : location.origin);
}

/** The browser's own; a worker, which starts from this same script, has no elements. */
const { getAttribute, setAttribute, setAttributeNS } = (globalThis.Element ?? Object).prototype as Element;

function adaptElements(addresses: Addresses) {
  const root = addresses.toView("/", location.origin);
  const symbols = new Map<string, Promise<string>>();
  const symbolAddress = new WeakMap<Element, string>();

  /** An empty address stays so: `iframe.src = ""` closes a video. */
  function adapted(name: string, value: string, from?: string): string {
    if (value === "") return value;
    return name === "srcset" ? addresses.srcset(value, from) : addresses.toView(value, from);
  }

  /** Without it, the page could not read what it loads: details of an error, pixels of an image, rules of a style sheet. */
  function askAccess(el: Element, address: string): void {
    if (address.includes(root) && "crossOrigin" in el && el.crossOrigin === null)
      setAttribute.call(el, "crossorigin", "anonymous");
  }

  /** Symbols of another file are refused to a page without an origin: it takes them from its own copy. */
  function takeSymbol(el: Element): void {
    const address = getAttribute.call(el, "href") ?? getAttribute.call(el, "xlink:href") ?? "";
    const [file = "", id = ""] = address.split("#");
    if (!file || !id || file.startsWith("blob:")) return;
    symbolAddress.set(el, address);
    const url = addresses.toView(file);
    let copy = symbols.get(url);
    if (copy === undefined) {
      copy = fetch(url)
        .then(async (r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
        .then((text) => URL.createObjectURL(new Blob([text], { type: "image/svg+xml" })));
      symbols.set(url, copy);
    }
    copy.then(
      (own) => symbolAddress.get(el) === address && setAttribute.call(el, "href", `${own}#${id}`),
      () => symbols.delete(url),
    );
  }

  /** Not the access of images, whose attributes React compares with its own; a style sheet text by text, as libraries remove their rules. */
  function adapt(el: Element, from?: string): void {
    for (const name of LOADED[el.tagName] ?? []) {
      const value = getAttribute.call(el, name);
      if (!value) continue;
      const address = adapted(name, value, from);
      if (el.matches('script,link:not([as="image"])')) askAccess(el, address);
      if (address !== value) setAttribute.call(el, name, address);
    }
    if (el.tagName === "use" && el.isConnected) takeSymbol(el);
    if (el.tagName === "LINK") el.removeAttribute("integrity");
    el.removeAttribute("referrerpolicy");
    if (el.matches(REFERRER) && getAttribute.call(el, "content") !== "no-referrer")
      setAttribute.call(el, "content", "no-referrer");
    for (const text of el.tagName === "STYLE" ? el.childNodes : []) {
      const css = addresses.style(text.nodeValue ?? "", from);
      if (css !== (text.nodeValue ?? "")) text.nodeValue = css;
    }
    const style = getAttribute.call(el, "style");
    if (style?.includes("url(")) {
      const css = addresses.style(style, from);
      if (css !== style) setAttribute.call(el, "style", css);
    }
  }

  function adaptAll(node: Element | DocumentFragment, from?: string): void {
    if (node instanceof Element) adapt(node, from);
    for (const el of node.querySelectorAll(LOADERS)) adapt(el, from);
    for (const template of node.querySelectorAll("template")) adaptAll(template.content, from);
  }

  /** Addresses the application writes on its elements, and reads back as it wrote them; at once, where the browser acts before the observer. */
  function adaptProperties(): void {
    const isLoaded = (el: Element, name: string): boolean => LOADED[el.tagName]?.includes(name) ?? false;
    Element.prototype.getAttribute = function (name) {
      const value = getAttribute.call(this, name);
      if (value === null) return value;
      const key = String(name).toLowerCase();
      if (this.tagName === "use" && key.endsWith("href")) return symbolAddress.get(this) ?? value;
      const isAddress = isLoaded(this, key) || key === "style" || this.tagName === "A";
      return isAddress ? value.replaceAll(root, "/") : value;
    };
    Element.prototype.setAttribute = function (name, value) {
      const key = String(name).toLowerCase();
      if (key === "referrerpolicy" || (key === "content" && this.matches(REFERRER))) return;
      if (!isLoaded(this, key)) return setAttribute.call(this, name, value);
      const address = adapted(key, String(value));
      askAccess(this, address);
      setAttribute.call(this, name, address);
    };
    Element.prototype.setAttributeNS = function (space, name, value) {
      setAttributeNS.call(this, space, name, value);
      if (name.endsWith("href")) adapt(this);
    };
    for (const { prototype } of [
      HTMLAnchorElement,
      HTMLIFrameElement,
      HTMLImageElement,
      HTMLLinkElement,
      HTMLScriptElement,
    ])
      Object.defineProperty(prototype, "referrerPolicy", { get: () => "", set: () => undefined });
    Object.defineProperty(HTMLMetaElement.prototype, "content", {
      ...Object.getOwnPropertyDescriptor(HTMLMetaElement.prototype, "content"),
      set(this: Element, value: unknown) {
        this.setAttribute("content", String(value));
      },
    });
    readAsServer(HTMLAnchorElement.prototype, "href", addresses);
    for (const [tag, names] of Object.entries(LOADED))
      for (const name of names) {
        // On its own class or on a shared one, as `HTMLMediaElement` for a video.
        let owner: object | null = document.createElement(tag);
        while (owner !== null && !Object.hasOwn(owner, name))
          owner = Object.getPrototypeOf(owner) as object | null;
        if (owner === null) continue;
        readAsServer(owner, name, addresses);
        const real = Object.getOwnPropertyDescriptor(owner, name);
        Object.defineProperty(owner, name, {
          ...real,
          set(this: Element, value: unknown) {
            const address = adapted(name, String(value));
            askAccess(this, address);
            real?.set?.call(this, address);
          },
        });
      }
    window.Audio = built(Audio, (address?: string) =>
      address === undefined ? [] : [addresses.toView(address)],
    );
    const { insertRule, replace, replaceSync } = CSSStyleSheet.prototype;
    CSSStyleSheet.prototype.insertRule = function (rule, i) {
      return insertRule.call(this, addresses.style(rule), i);
    };
    CSSStyleSheet.prototype.replace = function (css) {
      return replace.call(this, addresses.style(css));
    };
    CSSStyleSheet.prototype.replaceSync = function (css) {
      replaceSync.call(this, addresses.style(css));
    };
    for (const name of ["write", "writeln"] as const) {
      const real = Document.prototype[name];
      Document.prototype[name] = function (...texts: string[]) {
        real.call(this, texts.join("").replace(/(\s(?:src|href)\s*=\s*["']?)\/(?!\/)/giu, `$1${root}`));
      };
    }
  }

  function follow(target: Node): void {
    new MutationObserver((changes) => {
      let hasTitle = false;
      const done = new Set<Node>();
      for (const { type, target: changed, addedNodes } of changes) {
        const { nodeName } = changed;
        if (nodeName === "TITLE") hasTitle = true;
        if (type === "attributes" || nodeName === "STYLE") adapt(changed as Element);
        else
          for (const node of addedNodes) {
            // Added under a node of the same turn: already adapted with it.
            if (node instanceof Element && !done.has(changed)) adaptAll(node);
            done.add(node);
          }
      }
      if (hasTitle) tell({ title: document.title });
    }).observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["src", "srcset", "href", "poster", "data", "style", "referrerpolicy"],
    });
  }

  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (o) {
    const shadow = attachShadow.call(this, o);
    follow(shadow);
    return shadow;
  };

  return { adaptAll, adaptProperties, follow };
}

/** Attributes changed for the time the browser acts on them; the application finds its own again. */
function during(el: Element, attributes: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(attributes)) {
    const before = getAttribute.call(el, name);
    if (before === value) continue;
    setAttribute.call(el, name, value);
    setTimeout(() => (before === null ? el.removeAttribute(name) : setAttribute.call(el, name, before)));
  }
}

const linkOf = (e: MouseEvent): Element | undefined =>
  e.composedPath().find((n): n is Element => n instanceof Element && n.matches("a[href],area[href]"));
/** Also of a link drawn in an SVG image, whose properties are not texts. */
function addressOf(link: Element): string {
  const address = getAttribute.call(link, "href") ?? "";
  return URL.canParse(address, document.baseURI) ? new URL(address, document.baseURI).href : address;
}
const isWeb = (address: string): boolean => /^https?:/iu.test(address);

/** Saves a copy: the browser lets a page without an origin neither name a file nor stay when it asks for one. */
async function download(address: string, name: string): Promise<void> {
  const file = await (await fetch(address)).blob();
  const copy = document.createElement("a");
  copy.href = URL.createObjectURL(file);
  copy.download = name || (new URL(address).pathname.split("/").pop() ?? "");
  copy.click();
}

/** Links and forms go to the server; another tab is asked of Elpis, which opens it on the same preview. */
function followNavigation({ toView, toServer }: Addresses): void {
  /** A name that no frame of the page has stands for another tab. */
  function targetOf(el: Element): string {
    const name =
      getAttribute.call(el, "target") ||
      (document.querySelector<HTMLBaseElement>("base[target]")?.target ?? "");
    const isOwn = [...document.querySelectorAll("iframe,frame")].some((f) => f.getAttribute("name") === name);
    return !name || isOwn || /^_(?:self|parent|top)$/iu.test(name) ? name.toLowerCase() : "_blank";
  }
  /** There is no page but this one: no tab, no page above. */
  const here = (el: Element): Record<string, string> =>
    /^_(?:blank|parent|top)$/u.test(targetOf(el)) ? { target: "_self" } : {};

  function askTab(e: MouseEvent, link: Element | undefined): void {
    if (e.defaultPrevented || link === undefined || e.button > 1 || link.hasAttribute("download")) return;
    if (!e.button && !e.ctrlKey && !e.metaKey && !e.shiftKey && targetOf(link) !== "_blank") return;
    if (!isWeb(addressOf(link))) return;
    e.preventDefault();
    tell({ open: toServer(addressOf(link)) });
  }
  function onLink(e: MouseEvent): void {
    const link = linkOf(e);
    askTab(e, link);
    if (e.defaultPrevented || link === undefined || e.button > 0) return;
    const href = addressOf(link);
    const address = toView(href);
    if (link.hasAttribute("download")) {
      if (address === href) return;
      e.preventDefault();
      return void download(address, getAttribute.call(link, "download") ?? "");
    }
    // For an address it may not open from here, such as a mail, Chrome would leave the page.
    if (!isWeb(href)) return /^javascript:/iu.test(href) ? undefined : e.preventDefault();
    const [page] = location.href.split("#");
    if (href.includes("#") && href.split("#")[0] === page) return;
    during(link, { href: address, ...here(link) });
  }
  window.addEventListener("click", onLink);
  window.addEventListener("auxclick", onLink);
  const { click } = HTMLElement.prototype;
  HTMLAnchorElement.prototype.click = function () {
    // Out of the page, the window does not hear of it.
    if (!this.isConnected) this.addEventListener("click", onLink, { once: true });
    click.call(this);
  };
  // Where the application stops the click on its way: once it has had its say.
  window.addEventListener(
    "click",
    (e) => {
      const link = linkOf(e);
      setTimeout(() => askTab(e, link));
    },
    true,
  );

  const aim = (form: HTMLFormElement, by?: HTMLElement | null): void => {
    const [el, name] = by?.hasAttribute("formaction") ? [by, "formaction"] : [form, "action"];
    during(el, { [name]: toView(getAttribute.call(el, name) || location.href) });
    during(form, here(form));
  };
  const onSubmit = (e: SubmitEvent): void => {
    if (!e.defaultPrevented) aim(e.target as HTMLFormElement, e.submitter);
  };
  window.addEventListener("submit", onSubmit);
  for (const name of ["stopPropagation", "stopImmediatePropagation"] as const) {
    const real = Event.prototype[name];
    Event.prototype[name] = function () {
      // The window will not hear of it.
      if (this instanceof SubmitEvent) onSubmit(this);
      real.call(this);
    };
  }
  const { submit } = HTMLFormElement.prototype;
  HTMLFormElement.prototype.submit = function () {
    aim(this);
    submit.call(this);
  };
  window.open = (address = "", target = "") => {
    const url = new URL(String(address), document.baseURI).href;
    if (/^_(?:self|top|parent)$/iu.test(target)) location.href = toView(url);
    else tell({ open: toServer(url) });
    return null;
  };
}

/** Address of the page as the application knows it, written in the frame where the browser allows it, which Safari does not; `leave` writes back the one the browser returns to. */
function keepAddress({ toServer, toView }: Addresses): { show: () => void; leave: () => void } {
  const { prototype } = History;
  const { replaceState } = prototype;
  const show = (): void => {
    tell({ page: toServer(location.href).slice(location.origin.length), title: document.title });
  };
  for (const name of ["pushState", "replaceState"] as const) {
    const real = prototype[name];
    prototype[name] = function (state, unused, address) {
      const shown = address == null ? address : toServer(new URL(address, document.baseURI).href);
      try {
        real.call(this, state, unused, shown);
      } catch (e) {
        if (!(e instanceof DOMException) || e.name !== "SecurityError") throw e;
        real.call(this, state, unused);
      }
      show();
    };
  }
  const write = (address: string): void => {
    try {
      replaceState.call(history, history.state, "", address);
    } catch (e) {
      if (!(e instanceof DOMException)) throw e;
    }
  };
  write(toServer(location.href));
  return { show, leave: () => write(toView(location.href)) };
}

type Names = Readonly<Record<string, string>>;
interface ImportMap {
  readonly imports?: Names;
  readonly scopes?: Readonly<Record<string, Names>>;
}

/** What the browser keeps of a page as it reads it, and would lose when it reads it again: the fields of a form written around the rows of a table, the first line of a text. */
function keepReading(root: Element): void {
  const fields = [...root.querySelectorAll(FIELDS)];
  const forms = root.querySelectorAll(":is(table,tbody,thead,tfoot,tr)>form");
  for (const [i, form] of forms.entries()) {
    const id = form.getAttribute("id") ?? `elpis-form-${i}`;
    form.setAttribute("id", id);
    // Up to the next form, which takes the ones after it.
    for (const field of fields)
      if (
        form.closest("table")?.contains(field) &&
        form.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING
      )
        field.setAttribute("form", id);
  }
  for (const text of root.querySelectorAll("pre,textarea")) text.prepend("\n");
}

/** The page once whole, with its addresses and its modules under the view. */
function read(
  html: string,
  server: PreviewedServer,
  addresses: Addresses,
  adaptAll: (page: Element, from: string) => void,
): string {
  // Read without scripts, the content of a `noscript` would be shown, and end the head; a script or a comment may only speak of it.
  const text = html.replace(
    /(<script\b[\s\S]*?<\/script\b[^>]*>|<!--[\s\S]*?--!?>)|(<noscript\b[^>]*>)[\s\S]*?(?=<\/noscript)/giu,
    (_all, other: string | undefined, start: string) => other ?? start,
  );
  const page = new DOMParser().parseFromString(text, "text/html");
  const from = page.baseURI;
  const type = page.doctype === null ? "" : new XMLSerializer().serializeToString(page.doctype);
  const root = page.documentElement;
  // Firefox gives a style sheet already read here, where nothing is loaded, to the page shown with the same text.
  root.remove();
  for (const style of root.querySelectorAll("style"))
    if (style.textContent.includes("@import")) style.append(" ");
  for (const policy of root.querySelectorAll(POLICIES)) policy.remove();
  if (server.refresh) {
    const refresh = page.createElement("meta");
    refresh.httpEquiv = "refresh";
    refresh.content = server.refresh;
    root.querySelector("head")?.prepend(refresh);
  }
  for (const refresh of root.querySelectorAll<HTMLMetaElement>('meta[http-equiv="refresh" i]'))
    refresh.content = refresh.content.replace(
      /^([\s\d.]*[\s;,]\s*(?:url\s*=\s*)?["']?)([^\s"']+)/iu,
      (_all, start: string, address: string) => start + addresses.toView(address, from),
    );
  adaptAll(root, from);
  keepReading(root);
  const own = root.querySelector('script[type="importmap"]');
  const map = parsedObject(own?.textContent ?? "") as ImportMap;
  own?.remove();
  const inView = (names: Names = {}): Names =>
    Object.fromEntries(Object.entries(names).map(([k, address]) => [k, addresses.toView(address, from)]));
  const view = `${server.base}/`;
  const imports = { "/": view, [view]: view, ...inView(map.imports) };
  const scopes = Object.fromEntries(
    Object.entries(map.scopes ?? {}).map(([k, names]) => [addresses.toView(k, from), inView(names)]),
  );
  const modules = page.createElement("script");
  modules.type = "importmap";
  modules.textContent = JSON.stringify({ ...map, imports, scopes }).replaceAll("<", "\\u003c");
  root.querySelector("head")?.prepend(modules);
  return type + root.outerHTML;
}

/** The page as its server wrote it: the browser keeps a long text in several nodes. */
const sentPage = (): string =>
  Array.from(document.querySelector("plaintext")?.childNodes ?? [], (part) => part.nodeValue ?? "").join("");

/** Shows the page that follows the script in the document as text, once its storages are there. */
export function showPage(
  server: PreviewedServer,
  addresses: Addresses,
  storages: { ready: Promise<void>; text: () => string },
): void {
  const { adaptAll, adaptProperties, follow } = adaptElements(addresses);
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      const html = read(sentPage().replace(/^\uFEFF/u, ""), server, addresses, adaptAll);
      // A turn later: Chrome does not run the modules of a page written while the former one ends.
      const shown = (): void => {
        const { show, leave } = keepAddress(addresses);
        const { write } = document;
        adaptProperties();
        // Opening the document forgets its listeners: the ones of the page come after these.
        document.open();
        followNavigation(addresses);
        for (const event of ["load", "hashchange", "popstate"]) window.addEventListener(event, show);
        window.addEventListener("pagehide", leave);
        follow(document);
        // A frame of the application asks its page, as this one asked Elpis; a frame of another site gets nothing.
        window.addEventListener("message", (e: MessageEvent<PageMessage | null>) => {
          if (e.data?.kept !== "" || e.data.view !== server.base) return;
          e.stopImmediatePropagation();
          e.source?.postMessage(storages.text(), { targetOrigin: "*" });
        });
        write.call(document, html);
        document.close();
      };
      void storages.ready.then(() => setTimeout(shown));
    },
    { once: true },
  );
}
