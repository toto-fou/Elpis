// SPDX-License-Identifier: MIT
/** services/browser/src/secret_util.ts — login with a secret of the vault: encoded forms of the password (network guard, purge of the outputs of /login), check and detection of the fields, typing. */

import type { ElementHandle, Locator, Page, Request as PwRequest } from "playwright";
import { noteFailure, tolerated } from "./best-effort.ts";

/** Handle of a field or of a button of the page (released by who receives it). */
export type Handle = ElementHandle<HTMLElement | SVGElement>;

/** Error of a login by secret: stable code, HTTP status, fields joined to the reply. */
export interface SecretError extends Error {
  code: string;
  status: number;
  details?: Record<string, unknown>;
}

/** Description of a field without its value. */
export interface FieldDescription {
  tag?: string;
  type?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  label?: string;
}

/** Login fields found without a target. */
interface DetectedFields {
  username: Handle | null;
  password: Handle | null;
}

const MIN_PURGE_LENGTH = 3;
const MASK = "[secret]";
const USERNAME_TYPES = new Set<string | null>(["text", "email", "tel", "url", "search", "number"]);

/** `scheme://host[:port]` of an http(s) address (WHATWG), else `null` (about:, data:, srcdoc, opaque origin). */
export function originOf(address: unknown): string | null {
  if (typeof address !== "string" || !address.trim() || !URL.canParse(address.trim())) return null;
  const u = new URL(address.trim());
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return u.origin === "null" ? null : u.origin;
}

export function secretError(
  code: string,
  message: string,
  status = 403,
  details: Record<string, unknown> | null = null,
): SecretError {
  const e = new Error(message) as SecretError;
  e.code = code;
  e.status = status;
  if (details) e.details = details;
  return e;
}

/** Forms under which a value can come back: raw, URL and form (%xx in upper and lower case, every byte encoded), HTML (named, decimal and hexadecimal entities, serialized text and attribute), JSON (`\/`, `\uXXXX` of the non-ASCII, of the HTML characters, of both or of all), base64 (three variants), hexadecimal; same list as valueForms of the relay (packages/browser/src/relay.ts). */
export function secretForms(v: unknown): string[] {
  if (typeof v !== "string" || v.length < MIN_PURGE_LENGTH) return [];
  const bytes = Buffer.from(v, "utf8");
  const b64 = bytes.toString("base64");
  const out = new Set([
    v,
    b64,
    b64.replace(/={1,2}$/, ""),
    bytes.toString("base64url"),
    bytes.toString("hex"),
  ]);
  const percents = [[...bytes].map((o) => `%${o.toString(16).padStart(2, "0").toUpperCase()}`).join("")];
  try {
    const url = encodeURIComponent(v);
    percents.push(
      url,
      url.replaceAll("%20", "+"),
      new URLSearchParams({ x: v }).toString().slice(2),
      encodeURI(v),
    );
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    /* half of a surrogate pair: no URL form */
  }
  for (const p of percents) {
    out.add(p);
    out.add(p.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
  }
  out.add(
    v
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;"),
  );
  out.add(
    v.replaceAll("&", "&amp;").replaceAll("\u00a0", "&nbsp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
  );
  out.add(v.replaceAll("&", "&amp;").replaceAll("\u00a0", "&nbsp;").replaceAll('"', "&quot;"));
  const car = [...v];
  const html = (c: string) => /[&<>"']/.test(c);
  const dec = (c: string) => `&#${c.codePointAt(0)};`;
  const hex = (c: string) => `&#x${c.codePointAt(0)!.toString(16)};`;
  out.add(car.map((c) => (html(c) ? dec(c) : c)).join(""));
  out.add(car.map((c) => (html(c) ? hex(c) : c)).join(""));
  out.add(car.map(dec).join(""));
  out.add(car.map(hex).join(""));
  out.add(car.map((c) => hex(c).toUpperCase().replace("&#X", "&#x")).join(""));
  const u4 = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;
  const uppercase = (j: string) => j.replace(/\\u([0-9a-f]{4})/g, (_m, h: string) => `\\u${h.toUpperCase()}`);
  const json = JSON.stringify(v).slice(1, -1);
  const ascii = json.replace(/[\u0080-\uffff]/g, u4);
  const safe = (j: string) => j.replace(/[<>&']/g, u4);
  for (const j of [json, ascii, safe(json), safe(ascii), v.split("").map(u4).join("")]) {
    out.add(j);
    out.add(j.replaceAll("/", "\\/"));
    out.add(uppercase(j));
  }
  return [...out].filter((x) => x.length >= MIN_PURGE_LENGTH).sort((a, b) => b.length - a.length);
}

// Only the WHOLE occurrences of a form are purged: a piece is never masked (a partial mask would be an oracle on a given text).
function purgeString(s: string, forms: readonly string[]): string {
  let t = s;
  for (const f of forms) if (t.includes(f)) t = t.split(f).join(MASK);
  return t;
}

/** Text purged of the `forms` (address, title, message, log line), to call BEFORE any cut; as it is without forms. */
export function purgeText(text: unknown, forms: readonly string[] | null | undefined): string {
  const s = typeof text === "string" ? text : String(text ?? "");
  return forms && forms.length ? purgeString(s, forms) : s;
}

/** Body and headers of a Playwright request as one text; empty when they cannot be read. */
export function requestBody(rq: Pick<PwRequest, "postData" | "headers">): string {
  try {
    return [rq.postData() || "", ...Object.values(rq.headers())].join("\n");
  } catch (e) {
    noteFailure("secret_util.chargeRequete", e);
    return "";
  }
}

/** Does an outgoing request carry one of the forms (address, body or headers)? */
export function requestCarriesSecret(
  url: string | null | undefined,
  body: string | null | undefined,
  forms: readonly string[],
): boolean {
  for (const f of forms) if ((url && url.includes(f)) || (body && body.includes(f))) return true;
  return false;
}

/** The one element among the VISIBLE ones (`nth` counts among them); the caller releases its handle. */
export async function pickVisible(
  candidates: Locator,
  { timeout, nth = null, what = "target" }: { timeout: number; nth?: number | null; what?: string },
): Promise<Handle> {
  const visible = candidates.filter({ visible: true });
  let n = await visible.count().catch(tolerated("secret_util.count", 0));
  for (const fin = Date.now() + Math.min(timeout, 1500); n === 0 && Date.now() < fin;) {
    await new Promise((r) => setTimeout(r, 150));
    n = await visible.count().catch(tolerated("secret_util.count", 0));
  }
  if (n === 0)
    throw secretError(
      "secret_target_required",
      `No visible element matches the ${what}: a field hidden by CSS is not a valid target.`,
      400,
      {
        fix: "Target the element displayed on screen (label, placeholder, role and name, or a ref from pw_find).",
      },
    );
  if (n > 1 && nth === null)
    throw secretError("secret_target_required", `${n} visible elements match the ${what}: refused.`, 400, {
      fix: "Narrow the target (label, placeholder, nth=K or a ref from pw_find).",
    });
  if (nth !== null && nth >= n)
    throw secretError(
      "secret_target_required",
      `nth=${nth} but only ${n} visible element(s) match the ${what}.`,
      400,
    );
  const h = await (nth === null ? visible.first() : visible.nth(nth)).elementHandle({ timeout });
  if (!h)
    throw secretError("secret_target_required", `The ${what} disappeared before it could be checked.`, 400);
  return h;
}

/** Check of a field before any secret, without a value: http(s) origin of its frame, shared by each parent frame up to the page, real type, editable, not transparent. Returns the origin. */
export async function checkHandle(h: Handle, field: string): Promise<string> {
  const frame = await h.ownerFrame();
  const origin = frame ? originOf(frame.url()) : null;
  if (!origin)
    throw secretError(
      "secret_scope_mismatch",
      "The field's frame has no http(s) origin (about:blank, srcdoc, data:…): input refused.",
      403,
    );
  for (let f = frame!.parentFrame(); f; f = f.parentFrame())
    if (originOf(f.url()) !== origin)
      throw secretError(
        "secret_scope_mismatch",
        `The field's frame is embedded in a page of another origin (${originOf(f.url()) || "not http(s)"}): input refused.`,
        403,
      );
  const info = await h.evaluate((el) => {
    let opacity = 1;
    for (
      let n: Element | null = el;
      n && n.nodeType === 1;
      n = n.parentElement || (n.getRootNode() && (n.getRootNode() as ShadowRoot).host) || null
    )
      opacity *= parseFloat(getComputedStyle(n).opacity) || 0;
    return {
      input: el instanceof HTMLInputElement,
      area: el instanceof HTMLTextAreaElement,
      type: el instanceof HTMLInputElement ? el.type : null,
      writable:
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !el.disabled && !el.readOnly,
      opacity,
    };
  });
  if (info.opacity < 0.05)
    throw secretError(
      "secret_target_required",
      "The field is transparent: an invisible field is not a valid target for a secret.",
      400,
    );
  if (!info.writable)
    throw secretError(
      "secret_target_required",
      "The field is not an editable input (disabled, read-only or not a form field).",
      400,
    );
  if (field === "password" && !(info.input && info.type === "password"))
    throw secretError(
      "secret_target_required",
      'A password can only be typed into an <input type="password"> field.',
      400,
    );
  if (field === "username" && !(info.area || (info.input && USERNAME_TYPES.has(info.type))))
    throw secretError(
      "secret_target_required",
      "A username is typed into a text field (text, email, tel, url, search, number) or a text area.",
      400,
    );
  return origin;
}

/** Explicit target checked: one visible element, then `checkHandle`. Returns `{ h, origin }`; the handle is to be released. */
export async function checkField(
  candidates: Locator,
  { field, timeout, nth = null }: { field: string; timeout: number; nth?: number | null },
): Promise<{ h: Handle; origin: string }> {
  const h = await pickVisible(candidates, { timeout, nth, what: `${field} target` });
  try {
    return { h, origin: await checkHandle(h, field) };
  } catch (e) {
    await h.dispose().catch(tolerated("secret_util.dispose"));
    throw e;
  }
}

/** Enclosing form (or formaction of the button): neither an explicit GET nor another origin than `origin`; read without a property that a named field could override. */
export async function checkForm(h: Handle, origin: string): Promise<void> {
  const f = await h.evaluate((el) => {
    const attr = (n: Element, a: string) => Element.prototype.getAttribute.call(n, a);
    const form =
      el instanceof HTMLInputElement || el instanceof HTMLButtonElement || el instanceof HTMLTextAreaElement
        ? el.form
        : null;
    const actionForm: string = form
      ? Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "action")!.get!.call(form)
      : "";
    const fa = attr(el, "formaction");
    let action: string | null;
    try {
      action = new URL(fa ? fa : actionForm || location.href, document.baseURI).origin;
    } catch {
      action = null;
    }
    return {
      form: Boolean(form),
      methode: String(attr(el, "formmethod") || (form ? attr(form, "method") : "") || "").toLowerCase(),
      action,
    };
  });
  if (!f.form && !f.methode) return;
  if (f.methode && f.methode !== "post")
    throw secretError(
      "secret_scope_mismatch",
      "Submitting this form would not be a POST: the secret would end up in an address.",
      403,
      { fix: "This page does not log in through a POST form: ask the user for another way to log in." },
    );
  if (f.action !== origin)
    throw secretError(
      "secret_scope_mismatch",
      `The form posts to another origin (${f.action || "unreadable"}) than the field's (${origin}): refused.`,
      403,
    );
}

/** Types the value (`fill`) then, for the password, checks again in the page without returning any of it: type, active field, typed length; else field emptied and refusal. */
export async function fillField(
  h: Handle,
  value: string,
  { field, timeout, deadline = Infinity }: { field: string; timeout: number; deadline?: number },
): Promise<void> {
  const rest = deadline - Date.now();
  if (rest < 300)
    throw secretError("secret_login_failed", "Login deadline reached before input: nothing was typed.", 408);
  await h.fill(value, { timeout: Math.min(timeout, rest) });
  if (field !== "password") return;
  const state: { type: string; actif?: boolean; length?: boolean } = await h
    .evaluate(
      (el: HTMLElement & { value?: unknown }, n: number) => ({
        type: el instanceof HTMLInputElement ? el.type : "other",
        actif: (el.getRootNode() as Document | ShadowRoot).activeElement === el,
        length: typeof el.value === "string" && el.value.length === n,
      }),
      value.length,
    )
    .catch(() => ({ type: "other" }));
  if (state.type === "password" && state.actif && state.length) return;
  await clearField(h);
  throw secretError(
    "secret_target_required",
    state.type !== "password"
      ? "The field changed type during input: value cleared, login refused."
      : "The password field lost focus or did not keep the typed value (length limit, script): value cleared, login refused.",
    400,
  );
}

/** Default button of the field's form (the one Enter triggers without submit_target): neither a formmethod other than POST nor a formaction of another origin. */
export async function checkDefaultButton(h: Handle, origin: string): Promise<void> {
  const b = await h.evaluate((el) => {
    const attr = (n: Element, a: string) => Element.prototype.getAttribute.call(n, a);
    const form = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.form : null;
    if (!form) return null;
    const els: Element[] = Array.from(
      Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "elements")!.get!.call(form),
    );
    const button = els.find(
      (e) =>
        (e instanceof HTMLButtonElement && e.type === "submit") ||
        (e instanceof HTMLInputElement && ["submit", "image"].includes(e.type)),
    );
    if (!button) return null;
    const fa = attr(button, "formaction");
    let action: string | null;
    try {
      action = fa ? new URL(fa, document.baseURI).origin : null;
    } catch {
      action = "unreadable";
    }
    return { methode: String(attr(button, "formmethod") || "").toLowerCase(), action };
  });
  if (!b) return;
  if (b.methode && b.methode !== "post")
    throw secretError(
      "secret_scope_mismatch",
      "The form's default button would not submit with POST: the secret would end up in an address.",
      403,
    );
  if (b.action && b.action !== origin)
    throw secretError(
      "secret_scope_mismatch",
      `The form's default button posts to another origin (${b.action}) than the field's (${origin}): refused.`,
      403,
    );
}

/** Empties a field (failed login); no error when it is gone. */
export async function clearField(h: Handle): Promise<void> {
  await h
    .evaluate((el) => {
      if ("value" in el) el.value = "";
    })
    .catch(tolerated("secret_util.evaluate"));
}

/** Description of a field without its value: tag, type, name, id, autocomplete, label. */
export async function describeField(h: Handle): Promise<FieldDescription> {
  return h
    .evaluate((el: HTMLElement & { labels?: NodeListOf<HTMLLabelElement> | null }) => {
      const net = (s: string | null | undefined) =>
        String(s || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 80);
      const labels = el.labels
        ? Array.from(el.labels)
            .map((l) => l.textContent)
            .join(" ")
        : "";
      return {
        tag: el.tagName.toLowerCase(),
        type: el instanceof HTMLInputElement ? el.type : "",
        name: net(el.getAttribute("name")),
        id: net(el.id),
        autocomplete: net(el.getAttribute("autocomplete")),
        label: net(el.getAttribute("aria-label") || labels || el.getAttribute("placeholder")),
      };
    })
    .catch(tolerated("secret_util.evaluate", {}));
}

// Handles of the visible elements of a selector, over every frame of the page.
async function visibleEverywhere(page: Page, selector: string): Promise<Handle[]> {
  const out: Handle[] = [];
  for (const f of page.frames()) {
    if (f.isDetached()) continue;
    const loc = f.locator(selector).filter({ visible: true });
    const n = Math.min(await loc.count().catch(tolerated("secret_util.count", 0)), 10);
    for (let i = 0; i < n; i++) {
      const h = await loc
        .nth(i)
        .elementHandle({ timeout: 1000 })
        .catch(tolerated("secret_util.elementHandle", null));
      if (h) out.push(h);
    }
  }
  return out;
}

// Number of visible elements of a selector over every frame, without a handle.
async function visibleCount(page: Page, selector: string): Promise<number> {
  let n = 0;
  for (const f of page.frames())
    if (!f.isDetached())
      n += await f
        .locator(selector)
        .filter({ visible: true })
        .count()
        .catch(tolerated("secret_util.count", 0));
  return n;
}

// Candidates of the same form as `ref` when it has one; else the list as it is.
async function sameForm(list: Handle[], ref: Handle | null): Promise<Handle[]> {
  if (!ref) return list;
  const formRef = await ref
    .evaluateHandle((el: HTMLElement & { form?: HTMLFormElement | null }) => el.form || null)
    .catch(tolerated("secret_util.evaluateHandle", null));
  if (!formRef || !formRef.asElement()) {
    if (formRef) await formRef.dispose().catch(tolerated("secret_util.dispose"));
    return list;
  }
  const guards: Handle[] = [];
  for (const h of list)
    if (
      await h
        .evaluate((el: HTMLElement & { form?: HTMLFormElement | null }, f) => el.form === f, formRef)
        .catch(tolerated("secret_util.evaluate", false))
    )
      guards.push(h);
  await formRef.dispose().catch(tolerated("secret_util.dispose"));
  return guards;
}

// Visible and editable text, e-mail or phone field that precedes the password in its form; null without a form.
async function previousInForm(passwordHandle: Handle): Promise<Handle | null> {
  const r = await passwordHandle
    .evaluateHandle((pw: HTMLInputElement) => {
      const form = pw.form;
      if (!form) return null;
      const els: Element[] = Array.from(
        Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "elements")!.get!.call(form),
      );
      const seen = (el: Element) => {
        const b = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        return b.width > 0 && b.height > 0 && st.visibility !== "hidden" && st.display !== "none";
      };
      for (let j = els.indexOf(pw) - 1; j >= 0; j--) {
        const el = els[j];
        if (
          el instanceof HTMLInputElement &&
          ["text", "email", "tel"].includes(el.type) &&
          !el.disabled &&
          !el.readOnly &&
          seen(el)
        )
          return el;
      }
      return null;
    })
    .catch(tolerated("secret_util.evaluateHandle", null));
  const el = r && r.asElement();
  if (!el && r) await r.dispose().catch(tolerated("secret_util.dispose"));
  return el || null;
}

// Choice among candidates: one → it, none → null, several → secret_target_required with their description.
async function onlyOne(field: string, list: Handle[], others: Handle[]): Promise<Handle | null> {
  if (list.length <= 1) {
    for (const h of others) await h.dispose().catch(tolerated("secret_util.dispose"));
    return list[0] || null;
  }
  const candidates: FieldDescription[] = [];
  for (const h of list.slice(0, 5)) candidates.push(await describeField(h));
  for (const h of [...list, ...others]) await h.dispose().catch(tolerated("secret_util.dispose"));
  throw secretError(
    "secret_target_required",
    `${list.length} visible ${field} fields could be the login field: pass ${field}_target.`,
    400,
    { field, candidates },
  );
}

/** Fields found without a target (every frame): current-password or only visible password; username, e-mail or text identifier that precedes it in its form; ambiguity → secret_target_required. */
export async function detectFields(
  page: Page,
  {
    fields = ["username", "password"],
    timeout = 1500,
  }: { fields?: readonly string[]; timeout?: number } = {},
): Promise<DetectedFields> {
  const wanted = new Set(fields);
  const NOT_PASSWORD = ":not([type=password i]):not([type=hidden i])";
  const USERNAME_PATTERNS = [
    `input[autocomplete~=username i]${NOT_PASSWORD}`,
    `input[autocomplete~=email i]${NOT_PASSWORD}`,
  ];
  const ONE_FIELD = ["input[type=password i]", ...USERNAME_PATTERNS].join(", ");
  for (
    const fin = Date.now() + Math.min(timeout, 2000);
    Date.now() < fin && !(await visibleCount(page, ONE_FIELD));
  )
    await new Promise((r) => setTimeout(r, 200));
  let p = await visibleEverywhere(page, "input[type=password i][autocomplete~=current-password i]");
  if (!p.length)
    p = await visibleEverywhere(page, "input[type=password i]:not([autocomplete~=new-password i])");
  if (!wanted.has("password") && p.length > 1) {
    for (const h of p) await h.dispose().catch(tolerated("secret_util.dispose"));
    p = [];
  }
  const password = await onlyOne("password", p, []);
  let username: Handle | null = null;
  try {
    if (wanted.has("username")) {
      for (const pattern of USERNAME_PATTERNS) {
        const all = await visibleEverywhere(page, pattern);
        const guards = await sameForm(all, password);
        if (!guards.length) {
          for (const h of all) await h.dispose().catch(tolerated("secret_util.dispose"));
          continue;
        }
        username = await onlyOne(
          "username",
          guards,
          all.filter((h) => !guards.includes(h)),
        );
        break;
      }
      if (!username && password) username = await previousInForm(password);
    }
  } catch (e) {
    if (password) await password.dispose().catch(tolerated("secret_util.dispose"));
    throw e;
  }
  if (password && !wanted.has("password")) {
    await password.dispose().catch(tolerated("secret_util.dispose"));
    return { username, password: null };
  }
  return { username, password };
}
