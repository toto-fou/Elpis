// SPDX-License-Identifier: MIT
/** services/browser/src/secret_util.ts — login with a secret of the vault: encoded forms of the password (network guard, purge of the outputs of /login), check and detection of the fields, typing. */

import type { ElementHandle, Locator, Page, Request as RequetePw } from "playwright";
import { noteFailure, tolerated } from "./best-effort.ts";

/** Handle of a field or of a button of the page (released by who receives it). */
export type Poignee = ElementHandle<HTMLElement | SVGElement>;

/** Error of a login by secret: stable code, HTTP status, fields joined to the reply. */
export interface ErreurSecret extends Error {
  code: string;
  statut: number;
  details?: Record<string, unknown>;
}

/** Description of a field without its value. */
export interface DescriptionChamp {
  tag?: string;
  type?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  label?: string;
}

/** Login fields found without a target. */
interface ChampsDetectes {
  username: Poignee | null;
  password: Poignee | null;
}

const LONGUEUR_MIN_PURGE = 3;
const MASQUE = "[secret]";
const TYPES_IDENTIFIANT = new Set<string | null>(["text", "email", "tel", "url", "search", "number"]);

/** `scheme://host[:port]` of an http(s) address (WHATWG), else `null` (about:, data:, srcdoc, opaque origin). */
export function origineDe(adresse: unknown): string | null {
  if (typeof adresse !== "string" || !adresse.trim() || !URL.canParse(adresse.trim())) return null;
  const u = new URL(adresse.trim());
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  return u.origin === "null" ? null : u.origin;
}

export function erreurSecret(
  code: string,
  message: string,
  statut = 403,
  details: Record<string, unknown> | null = null,
): ErreurSecret {
  const e = new Error(message) as ErreurSecret;
  e.code = code;
  e.statut = statut;
  if (details) e.details = details;
  return e;
}

/** Forms under which a value can come back: raw, URL and form (%xx in upper and lower case, every byte encoded), HTML (named, decimal and hexadecimal entities, serialized text and attribute), JSON (`\/`, `\uXXXX` of the non-ASCII, of the HTML characters, of both or of all), base64 (three variants), hexadecimal; same list as formesValeur of the relay (packages/browser/src/relais.ts). */
export function formesSecret(v: unknown): string[] {
  if (typeof v !== "string" || v.length < LONGUEUR_MIN_PURGE) return [];
  const octets = Buffer.from(v, "utf8");
  const b64 = octets.toString("base64");
  const out = new Set([
    v,
    b64,
    b64.replace(/={1,2}$/, ""),
    octets.toString("base64url"),
    octets.toString("hex"),
  ]);
  const pourcents = [[...octets].map((o) => `%${o.toString(16).padStart(2, "0").toUpperCase()}`).join("")];
  try {
    const url = encodeURIComponent(v);
    pourcents.push(
      url,
      url.replaceAll("%20", "+"),
      new URLSearchParams({ x: v }).toString().slice(2),
      encodeURI(v),
    );
  } catch (e) {
    if (!(e instanceof URIError)) throw e;
    /* half of a surrogate pair: no URL form */
  }
  for (const p of pourcents) {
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
  const majuscules = (j: string) =>
    j.replace(/\\u([0-9a-f]{4})/g, (_m, h: string) => `\\u${h.toUpperCase()}`);
  const json = JSON.stringify(v).slice(1, -1);
  const ascii = json.replace(/[\u0080-\uffff]/g, u4);
  const sur = (j: string) => j.replace(/[<>&']/g, u4);
  for (const j of [json, ascii, sur(json), sur(ascii), v.split("").map(u4).join("")]) {
    out.add(j);
    out.add(j.replaceAll("/", "\\/"));
    out.add(majuscules(j));
  }
  return [...out].filter((x) => x.length >= LONGUEUR_MIN_PURGE).sort((a, b) => b.length - a.length);
}

// Only the WHOLE occurrences of a form are purged: a piece is never masked (a partial mask would be an oracle on a given text).
function purgerChaine(s: string, formes: readonly string[]): string {
  let t = s;
  for (const f of formes) if (t.includes(f)) t = t.split(f).join(MASQUE);
  return t;
}

/** Text purged of the `formes` (address, title, message, log line), to call BEFORE any cut; as it is without forms. */
export function purgerTexte(texte: unknown, formes: readonly string[] | null | undefined): string {
  const s = typeof texte === "string" ? texte : String(texte ?? "");
  return formes && formes.length ? purgerChaine(s, formes) : s;
}

/** Body and headers of a Playwright request as one text; empty when they cannot be read. */
export function chargeRequete(rq: Pick<RequetePw, "postData" | "headers">): string {
  try {
    return [rq.postData() || "", ...Object.values(rq.headers())].join("\n");
  } catch (e) {
    noteFailure("secret_util.chargeRequete", e);
    return "";
  }
}

/** Does an outgoing request carry one of the forms (address, body or headers)? */
export function requetePorteSecret(
  url: string | null | undefined,
  corps: string | null | undefined,
  formes: readonly string[],
): boolean {
  for (const f of formes) if ((url && url.includes(f)) || (corps && corps.includes(f))) return true;
  return false;
}

/** The one element among the VISIBLE ones (`nth` counts among them); the caller releases its handle. */
export async function choisirVisible(
  candidats: Locator,
  { timeout, nth = null, quoi = "target" }: { timeout: number; nth?: number | null; quoi?: string },
): Promise<Poignee> {
  const visibles = candidats.filter({ visible: true });
  let n = await visibles.count().catch(tolerated("secret_util.count", 0));
  for (const fin = Date.now() + Math.min(timeout, 1500); n === 0 && Date.now() < fin;) {
    await new Promise((r) => setTimeout(r, 150));
    n = await visibles.count().catch(tolerated("secret_util.count", 0));
  }
  if (n === 0)
    throw erreurSecret(
      "secret_target_required",
      `No visible element matches the ${quoi}: a field hidden by CSS is not a valid target.`,
      400,
      {
        fix: "Target the element displayed on screen (label, placeholder, role and name, or a ref from pw_find).",
      },
    );
  if (n > 1 && nth === null)
    throw erreurSecret("secret_target_required", `${n} visible elements match the ${quoi}: refused.`, 400, {
      fix: "Narrow the target (label, placeholder, nth=K or a ref from pw_find).",
    });
  if (nth !== null && nth >= n)
    throw erreurSecret(
      "secret_target_required",
      `nth=${nth} but only ${n} visible element(s) match the ${quoi}.`,
      400,
    );
  const h = await (nth === null ? visibles.first() : visibles.nth(nth)).elementHandle({ timeout });
  if (!h)
    throw erreurSecret("secret_target_required", `The ${quoi} disappeared before it could be checked.`, 400);
  return h;
}

/** Check of a field before any secret, without a value: http(s) origin of its frame, shared by each parent frame up to the page, real type, editable, not transparent. Returns the origin. */
export async function controlerPoignee(h: Poignee, champ: string): Promise<string> {
  const frame = await h.ownerFrame();
  const origine = frame ? origineDe(frame.url()) : null;
  if (!origine)
    throw erreurSecret(
      "secret_scope_mismatch",
      "The field's frame has no http(s) origin (about:blank, srcdoc, data:…): input refused.",
      403,
    );
  for (let f = frame!.parentFrame(); f; f = f.parentFrame())
    if (origineDe(f.url()) !== origine)
      throw erreurSecret(
        "secret_scope_mismatch",
        `The field's frame is embedded in a page of another origin (${origineDe(f.url()) || "not http(s)"}): input refused.`,
        403,
      );
  const info = await h.evaluate((el) => {
    let opacite = 1;
    for (
      let n: Element | null = el;
      n && n.nodeType === 1;
      n = n.parentElement || (n.getRootNode() && (n.getRootNode() as ShadowRoot).host) || null
    )
      opacite *= parseFloat(getComputedStyle(n).opacity) || 0;
    return {
      input: el instanceof HTMLInputElement,
      area: el instanceof HTMLTextAreaElement,
      type: el instanceof HTMLInputElement ? el.type : null,
      ecriture:
        (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && !el.disabled && !el.readOnly,
      opacite,
    };
  });
  if (info.opacite < 0.05)
    throw erreurSecret(
      "secret_target_required",
      "The field is transparent: an invisible field is not a valid target for a secret.",
      400,
    );
  if (!info.ecriture)
    throw erreurSecret(
      "secret_target_required",
      "The field is not an editable input (disabled, read-only or not a form field).",
      400,
    );
  if (champ === "password" && !(info.input && info.type === "password"))
    throw erreurSecret(
      "secret_target_required",
      'A password can only be typed into an <input type="password"> field.',
      400,
    );
  if (champ === "username" && !(info.area || (info.input && TYPES_IDENTIFIANT.has(info.type))))
    throw erreurSecret(
      "secret_target_required",
      "A username is typed into a text field (text, email, tel, url, search, number) or a text area.",
      400,
    );
  return origine;
}

/** Explicit target checked: one visible element, then `controlerPoignee`. Returns `{ h, origine }`; the handle is to be released. */
export async function controlerChamp(
  candidats: Locator,
  { champ, timeout, nth = null }: { champ: string; timeout: number; nth?: number | null },
): Promise<{ h: Poignee; origine: string }> {
  const h = await choisirVisible(candidats, { timeout, nth, quoi: `${champ} target` });
  try {
    return { h, origine: await controlerPoignee(h, champ) };
  } catch (e) {
    await h.dispose().catch(tolerated("secret_util.dispose"));
    throw e;
  }
}

/** Enclosing form (or formaction of the button): neither an explicit GET nor another origin than `origine`; read without a property that a named field could override. */
export async function verifierFormulaire(h: Poignee, origine: string): Promise<void> {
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
    throw erreurSecret(
      "secret_scope_mismatch",
      "Submitting this form would not be a POST: the secret would end up in an address.",
      403,
      { fix: "This page does not log in through a POST form: ask the user for another way to log in." },
    );
  if (f.action !== origine)
    throw erreurSecret(
      "secret_scope_mismatch",
      `The form posts to another origin (${f.action || "unreadable"}) than the field's (${origine}): refused.`,
      403,
    );
}

/** Types the value (`fill`) then, for the password, checks again in the page without returning any of it: type, active field, typed length; else field emptied and refusal. */
export async function remplirChamp(
  h: Poignee,
  valeur: string,
  { champ, timeout, delaiAvant = Infinity }: { champ: string; timeout: number; delaiAvant?: number },
): Promise<void> {
  const reste = delaiAvant - Date.now();
  if (reste < 300)
    throw erreurSecret("secret_login_failed", "Login deadline reached before input: nothing was typed.", 408);
  await h.fill(valeur, { timeout: Math.min(timeout, reste) });
  if (champ !== "password") return;
  const etat: { type: string; actif?: boolean; longueur?: boolean } = await h
    .evaluate(
      (el: HTMLElement & { value?: unknown }, n: number) => ({
        type: el instanceof HTMLInputElement ? el.type : "other",
        actif: (el.getRootNode() as Document | ShadowRoot).activeElement === el,
        longueur: typeof el.value === "string" && el.value.length === n,
      }),
      valeur.length,
    )
    .catch(() => ({ type: "other" }));
  if (etat.type === "password" && etat.actif && etat.longueur) return;
  await viderChamp(h);
  throw erreurSecret(
    "secret_target_required",
    etat.type !== "password"
      ? "The field changed type during input: value cleared, login refused."
      : "The password field lost focus or did not keep the typed value (length limit, script): value cleared, login refused.",
    400,
  );
}

/** Default button of the field's form (the one Enter triggers without submit_target): neither a formmethod other than POST nor a formaction of another origin. */
export async function verifierBoutonParDefaut(h: Poignee, origine: string): Promise<void> {
  const b = await h.evaluate((el) => {
    const attr = (n: Element, a: string) => Element.prototype.getAttribute.call(n, a);
    const form = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.form : null;
    if (!form) return null;
    const els: Element[] = Array.from(
      Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "elements")!.get!.call(form),
    );
    const bouton = els.find(
      (e) =>
        (e instanceof HTMLButtonElement && e.type === "submit") ||
        (e instanceof HTMLInputElement && ["submit", "image"].includes(e.type)),
    );
    if (!bouton) return null;
    const fa = attr(bouton, "formaction");
    let action: string | null;
    try {
      action = fa ? new URL(fa, document.baseURI).origin : null;
    } catch {
      action = "unreadable";
    }
    return { methode: String(attr(bouton, "formmethod") || "").toLowerCase(), action };
  });
  if (!b) return;
  if (b.methode && b.methode !== "post")
    throw erreurSecret(
      "secret_scope_mismatch",
      "The form's default button would not submit with POST: the secret would end up in an address.",
      403,
    );
  if (b.action && b.action !== origine)
    throw erreurSecret(
      "secret_scope_mismatch",
      `The form's default button posts to another origin (${b.action}) than the field's (${origine}): refused.`,
      403,
    );
}

/** Empties a field (failed login); no error when it is gone. */
export async function viderChamp(h: Poignee): Promise<void> {
  await h
    .evaluate((el) => {
      if ("value" in el) el.value = "";
    })
    .catch(tolerated("secret_util.evaluate"));
}

/** Description of a field without its value: tag, type, name, id, autocomplete, label. */
export async function decrireChamp(h: Poignee): Promise<DescriptionChamp> {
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
async function visiblesPartout(page: Page, selecteur: string): Promise<Poignee[]> {
  const out: Poignee[] = [];
  for (const f of page.frames()) {
    if (f.isDetached()) continue;
    const loc = f.locator(selecteur).filter({ visible: true });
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
async function compteVisibles(page: Page, selecteur: string): Promise<number> {
  let n = 0;
  for (const f of page.frames())
    if (!f.isDetached())
      n += await f
        .locator(selecteur)
        .filter({ visible: true })
        .count()
        .catch(tolerated("secret_util.count", 0));
  return n;
}

// Candidates of the same form as `ref` when it has one; else the list as it is.
async function memeFormulaire(liste: Poignee[], ref: Poignee | null): Promise<Poignee[]> {
  if (!ref) return liste;
  const formRef = await ref
    .evaluateHandle((el: HTMLElement & { form?: HTMLFormElement | null }) => el.form || null)
    .catch(tolerated("secret_util.evaluateHandle", null));
  if (!formRef || !formRef.asElement()) {
    if (formRef) await formRef.dispose().catch(tolerated("secret_util.dispose"));
    return liste;
  }
  const gardes: Poignee[] = [];
  for (const h of liste)
    if (
      await h
        .evaluate((el: HTMLElement & { form?: HTMLFormElement | null }, f) => el.form === f, formRef)
        .catch(tolerated("secret_util.evaluate", false))
    )
      gardes.push(h);
  await formRef.dispose().catch(tolerated("secret_util.dispose"));
  return gardes;
}

// Visible and editable text, e-mail or phone field that precedes the password in its form; null without a form.
async function precedentDansFormulaire(mdp: Poignee): Promise<Poignee | null> {
  const r = await mdp
    .evaluateHandle((pw: HTMLInputElement) => {
      const form = pw.form;
      if (!form) return null;
      const els: Element[] = Array.from(
        Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "elements")!.get!.call(form),
      );
      const vu = (el: Element) => {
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
          vu(el)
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
async function unSeul(champ: string, liste: Poignee[], autres: Poignee[]): Promise<Poignee | null> {
  if (liste.length <= 1) {
    for (const h of autres) await h.dispose().catch(tolerated("secret_util.dispose"));
    return liste[0] || null;
  }
  const candidates: DescriptionChamp[] = [];
  for (const h of liste.slice(0, 5)) candidates.push(await decrireChamp(h));
  for (const h of [...liste, ...autres]) await h.dispose().catch(tolerated("secret_util.dispose"));
  throw erreurSecret(
    "secret_target_required",
    `${liste.length} visible ${champ} fields could be the login field: pass ${champ}_target.`,
    400,
    { field: champ, candidates },
  );
}

/** Fields found without a target (every frame): current-password or only visible password; username, e-mail or text identifier that precedes it in its form; ambiguity → secret_target_required. */
export async function detecterChamps(
  page: Page,
  {
    champs = ["username", "password"],
    timeout = 1500,
  }: { champs?: readonly string[]; timeout?: number } = {},
): Promise<ChampsDetectes> {
  const veut = new Set(champs);
  const NON_MDP = ":not([type=password i]):not([type=hidden i])";
  const MOTIFS_IDENTIFIANT = [
    `input[autocomplete~=username i]${NON_MDP}`,
    `input[autocomplete~=email i]${NON_MDP}`,
  ];
  const UN_CHAMP = ["input[type=password i]", ...MOTIFS_IDENTIFIANT].join(", ");
  for (
    const fin = Date.now() + Math.min(timeout, 2000);
    Date.now() < fin && !(await compteVisibles(page, UN_CHAMP));
  )
    await new Promise((r) => setTimeout(r, 200));
  let p = await visiblesPartout(page, "input[type=password i][autocomplete~=current-password i]");
  if (!p.length)
    p = await visiblesPartout(page, "input[type=password i]:not([autocomplete~=new-password i])");
  if (!veut.has("password") && p.length > 1) {
    for (const h of p) await h.dispose().catch(tolerated("secret_util.dispose"));
    p = [];
  }
  const password = await unSeul("password", p, []);
  let username: Poignee | null = null;
  try {
    if (veut.has("username")) {
      for (const motif of MOTIFS_IDENTIFIANT) {
        const tous = await visiblesPartout(page, motif);
        const gardes = await memeFormulaire(tous, password);
        if (!gardes.length) {
          for (const h of tous) await h.dispose().catch(tolerated("secret_util.dispose"));
          continue;
        }
        username = await unSeul(
          "username",
          gardes,
          tous.filter((h) => !gardes.includes(h)),
        );
        break;
      }
      if (!username && password) username = await precedentDansFormulaire(password);
    }
  } catch (e) {
    if (password) await password.dispose().catch(tolerated("secret_util.dispose"));
    throw e;
  }
  if (password && !veut.has("password")) {
    await password.dispose().catch(tolerated("secret_util.dispose"));
    return { username, password: null };
  }
  return { username, password };
}
