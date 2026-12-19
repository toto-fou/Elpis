// SPDX-License-Identifier: MIT
/** packages/bureau/src/waits.ts — staged waits on a desktop target (dHash, accessibility tree, OCR, UIA window): the conditions of `desktop_wait` and the settling after an action. */
import { bestEffort, estDict } from "@elpis/common";
import {
  BLANC_PY,
  ErreurPython,
  exigerDict,
  intPy,
  iterPy,
  lire,
  longueurPy,
  lowerPy,
  ouPy as ou,
  stripPy,
  strPy,
  veritePy,
} from "@elpis/common/legacy";
import { journal } from "@elpis/http";

import { primitivesBureau, rechercheRegexBureau } from "./ports";
import { chercherRe, compilerPy, echapperPy, ErreurRe, RegexNonGeree } from "./regex-py";
import { resolveElement, sequencePy } from "./session";

const log = journal("desktop");

export const STABLE_CEILING_MS = 8_000;
export const SETTLE_QUIET_MS = 700;
export const SETTLE_POLL_MS = 400;
export const ELEMENT_POLL_MS = 600;
export const TEXT_POLL_MS = 1500;
/** Length above which a pattern is not compiled (as the tool host's safe pattern check). */
const PATTERN_MAX = 2000;
const sameSigEnv = process.env["DESKTOP_SIG_SAME"] ?? "2";
/** Hamming distance under which two captures show the same screen (`DESKTOP_SIG_SAME`). */
export const SIG_SAME = veritePy(sameSigEnv) ? intPy(sameSigEnv) : 2;
const WINDOW_ROLES = new Set(["window", "dialog", "frame", "document", "pane", "panel"]);

/** Monotonic clock (seconds) and sleep: replaced by the tests. */
export type WaitClock = { monotonic(): number; sleep(seconds: number): Promise<void> };
const SYSTEM_CLOCK: WaitClock = {
  monotonic: () => performance.now() / 1000,
  sleep: (s) => new Promise((done) => setTimeout(done, s * 1000)),
};
let clock = SYSTEM_CLOCK;

export function installWaitClock(c: WaitClock | null): void {
  clock = c ?? SYSTEM_CLOCK;
}

function nowMs(): number {
  return Math.trunc(clock.monotonic() * 1000);
}

async function sleepMs(ms: number): Promise<void> {
  if (ms > 0) await clock.sleep(ms / 1000);
}

function isConversionError(e: unknown): boolean {
  return e instanceof ErreurPython && (e.type === "TypeError" || e.type === "ValueError");
}

/** `d.get(key)` (AttributeError when it is not a dict). */
function get(d: unknown, key: string): unknown {
  return lire(exigerDict(d), key) ?? null;
}

/** `(x or {})`. */
function dictOr(v: unknown): unknown {
  return veritePy(v) ? v : {};
}

function sigOf(res: unknown): unknown {
  return estDict(res) ? ou(lire(res, "sig") ?? null, "") : "";
}

const UNICODE_DIGIT = /^\p{Nd}$/u;
const WHITESPACE = new RegExp(`^${BLANC_PY}$`);
const HEX_LITERAL = /^[ \t\n\v\f\r]*([+-]?)(?:0[xX]_?)?([0-9a-fA-F](?:_?[0-9a-fA-F])*)[ \t\n\v\f\r]*$/;

/** Python's `int(text, 16)` (Unicode whitespace and digits, `0x` prefix, underscores); ValueError otherwise. */
function parseHexInt(s: string): bigint {
  let ascii = "";
  for (const c of s) {
    if (c.charCodeAt(0) < 128 && c.length === 1) ascii += c;
    else if (WHITESPACE.test(c)) ascii += " ";
    else if (UNICODE_DIGIT.test(c)) ascii += String(intPy(c));
    else throw new ErreurPython("ValueError", `invalid literal for int() with base 16: '${s}'`);
  }
  const m = HEX_LITERAL.exec(ascii);
  if (m === null) throw new ErreurPython("ValueError", `invalid literal for int() with base 16: '${s}'`);
  const v = BigInt(`0x${(m[2] ?? "").replaceAll("_", "")}`);
  return m[1] === "-" ? -v : v;
}

/** Hamming distance between two dHash signatures; 64 ("all differs") when one is missing or unreadable. */
export function hamHex(a: unknown, b: unknown): number {
  if (!veritePy(a) || !veritePy(b)) return 64;
  if (typeof a !== "string" || typeof b !== "string")
    throw new ErreurPython("TypeError", "int() can't convert non-string with explicit base");
  if (Array.from(a).length !== Array.from(b).length) return 64;
  let x: bigint;
  let y: bigint;
  try {
    x = parseHexInt(a);
    y = parseHexInt(b);
  } catch (e) {
    if (e instanceof ErreurPython && e.type === "ValueError") return 64;
    throw e;
  }
  let v = x ^ y;
  if (v < 0n) v = -v;
  return [...v.toString(2)].filter((c) => c === "1").length;
}

/** The screen stopped moving (near-identical signatures for `quietMs`), bounded; returns the ms waited. */
export async function waitStable(
  username: string,
  target: string,
  o: { timeoutMs: number; quietMs?: number; pollMs?: number },
): Promise<number> {
  const p = primitivesBureau();
  const quiet = o.quietMs ?? SETTLE_QUIET_MS;
  const poll = o.pollMs ?? SETTLE_POLL_MS;
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  let previous = sigOf(await p.grab(username, target));
  let stableSince = nowMs();
  while (nowMs() < deadline) {
    await sleepMs(poll);
    const current = sigOf(await p.grab(username, target));
    if (!veritePy(current) || !veritePy(previous) || hamHex(previous, current) > SIG_SAME)
      stableSince = nowMs();
    previous = current;
    if (nowMs() - stableSince >= quiet) break;
  }
  return nowMs() - start;
}

/** Did the accessibility probe succeed? A failure is never a verdict. */
export function probeOk(obs: unknown): boolean {
  return !(estDict(obs) && obs["ok"] === false);
}

/** Recorded center of an element, as integers; `null` when it has none. */
export function center(el: unknown): [number, number] | null {
  if (!veritePy(el)) return null;
  const c = sequencePy(ou(get(el, "center"), []));
  return c.n >= 2 ? [intPy(c.at(0)), intPy(c.at(1))] : null;
}

/** An element shown (or gone); a missing element gets one vision pass at the deadline. */
async function waitElement(
  username: string,
  target: string,
  query: string,
  o: { present: boolean; timeoutMs: number; pollMs?: number },
): Promise<[boolean, number]> {
  const p = primitivesBureau();
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  if (!query) return [true, 0];
  for (;;) {
    if (!probeOk(await p.probeTree(username, target))) {
      if (nowMs() >= deadline) return [false, nowMs() - start];
      await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
      continue;
    }
    const found = center(await resolveElement(username, target, { query })) !== null;
    if (found === o.present) return [true, nowMs() - start];
    if (nowMs() >= deadline) {
      if (o.present) {
        await p.observe(username, target, { prompt: query, use_vision: true, use_tree: true });
        if (center(await resolveElement(username, target, { query })) !== null)
          return [true, nowMs() - start];
      }
      return [false, nowMs() - start];
    }
    await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
  }
}

/** A text shown (or gone) on screen, read again by OCR only when the screen changed. */
async function waitText(
  username: string,
  target: string,
  text: string,
  o: { present: boolean; timeoutMs: number; pollMs?: number; cmp?: string },
): Promise<[boolean, number]> {
  const p = primitivesBureau();
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  const needle = stripPy(text || "");
  let first = true;
  let lastSig: unknown = "";
  let haystack: unknown = "";
  for (;;) {
    const current = sigOf(await p.grab(username, target));
    if (first || !veritePy(current) || hamHex(current, lastSig) > SIG_SAME) {
      const res = await p.readText(username, target, {});
      haystack = estDict(res) ? ou(lire(res, "text") ?? null, "") : "";
      lastSig = current;
      first = false;
    }
    if ((await textCmp(haystack, needle, o.cmp ?? "partiel")) === o.present) return [true, nowMs() - start];
    if (nowMs() >= deadline) return [false, nowMs() - start];
    await sleepMs(o.pollMs ?? TEXT_POLL_MS);
  }
}

function elementsOf(obs: unknown): unknown[] {
  const els = estDict(obs) ? (lire(obs, "elements") ?? null) : null;
  if (!veritePy(els)) return [];
  const it = iterPy(els);
  if (it === null) throw new ErreurPython("TypeError", "object is not iterable");
  return it;
}

/** A window, or at least `minNew` elements, in the accessibility tree. */
async function waitAppear(
  username: string,
  target: string,
  o: { timeoutMs: number; pollMs?: number; minNew?: number },
): Promise<[boolean, number]> {
  const p = primitivesBureau();
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  for (;;) {
    const shown = elementsOf(await p.probeTree(username, target)).filter(estDict);
    const windows = shown.filter((e) => WINDOW_ROLES.has(lowerPy(strPy(ou(get(e, "role"), "")))));
    if (windows.length > 0 || shown.length >= (o.minNew ?? 3)) return [true, nowMs() - start];
    if (nowMs() >= deadline) return [false, nowMs() - start];
    await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
  }
}

/** Python's `re.search`, off the event loop when the application installs the port; a refused or too long pattern: case-insensitive substring (an untranslatable one too, logged). */
async function regexSearch(haystack: string, needle: string): Promise<boolean> {
  try {
    if (longueurPy(needle) > PATTERN_MAX) throw new ErreurRe("pattern too long");
    const port = rechercheRegexBureau();
    if (port !== null) return await port(compilerPy(needle), haystack);
    return chercherRe(needle, haystack) !== null;
  } catch (e) {
    if (e instanceof RegexNonGeree)
      log.warn(`[desktop] pattern without a JavaScript equivalent, compared as a substring: ${needle}`);
    else if (!(e instanceof ErreurRe)) throw e;
    return lowerPy(haystack).includes(lowerPy(needle));
  }
}

/** Text comparison: `exact` (case and edge whitespace ignored), `regex` (search), else `partiel` (case-insensitive substring). */
export async function textCmp(
  haystack: unknown,
  needle: unknown,
  cmp: unknown = "partiel",
): Promise<boolean> {
  const h = veritePy(haystack) ? strPy(haystack) : "";
  const n = veritePy(needle) ? strPy(needle) : "";
  if (!stripPy(n)) return veritePy(stripPy(h));
  const c = lowerPy(stripPy(veritePy(cmp) ? strPy(cmp) : "partiel"));
  if (c === "exact") return lowerPy(stripPy(h)) === lowerPy(stripPy(n));
  if (c === "regex") return regexSearch(h, n);
  return lowerPy(h).includes(lowerPy(stripPy(n)));
}

/** Mode of a text or value expectation: `cmp`, else the boolean `match` (regex). */
export function expectCmp(expectation: unknown): string {
  const e = dictOr(expectation);
  const c = lowerPy(stripPy(strPy(ou(get(e, "cmp"), ""))));
  if (c === "partiel" || c === "exact" || c === "regex") return c;
  return veritePy(get(e, "match")) ? "regex" : "partiel";
}

export function valueMatches(value: unknown, needle: unknown, cmp: unknown = "partiel"): Promise<boolean> {
  return textCmp(value, needle, typeof cmp === "boolean" ? (cmp ? "regex" : "partiel") : cmp);
}

export function countOk(n: number, op: unknown, expected: number): boolean {
  const o = stripPy(veritePy(op) ? strPy(op) : "==");
  if (o === ">=" || o === "ge") return n >= expected;
  if (o === "<=" || o === "le") return n <= expected;
  if (o === ">" || o === "gt") return n > expected;
  if (o === "<" || o === "lt") return n < expected;
  return n === expected;
}

/** Value of an element: its accessibility `value`, else OCR on its id; an OCR failure reads as empty. */
async function readElementValue(username: string, target: string, el: unknown): Promise<unknown> {
  if (!veritePy(el)) return "";
  const v = get(el, "value");
  if (v !== null && v !== "") return strPy(v);
  const r = await bestEffort("[desktop] element value read", () =>
    primitivesBureau().readText(username, target, { element_id: strPy(ou(get(el, "id"), "")) }),
  );
  return estDict(r) ? ou(lire(r, "text") ?? null, "") : "";
}

/** An element's value matching (or not); one vision pass at the deadline. */
async function waitValue(
  username: string,
  target: string,
  query: string,
  expected: string,
  o: { present: boolean; cmp: string; timeoutMs: number; pollMs?: number },
): Promise<[boolean, number]> {
  const p = primitivesBureau();
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  for (;;) {
    if (!probeOk(await p.probeTree(username, target))) {
      if (nowMs() >= deadline) return [false, nowMs() - start];
      await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
      continue;
    }
    const el = query ? await resolveElement(username, target, { query }) : null;
    if (
      (await valueMatches(await readElementValue(username, target, dictOr(el)), expected, o.cmp)) ===
      o.present
    )
      return [true, nowMs() - start];
    if (nowMs() >= deadline) {
      if (o.present && query) {
        await p.observe(username, target, {
          prompt: query,
          use_vision: true,
          use_tree: true,
          persist_frame: false,
        });
        const seen = await resolveElement(username, target, { query });
        if (
          (await valueMatches(await readElementValue(username, target, dictOr(seen)), expected, o.cmp)) ===
          o.present
        )
          return [true, nowMs() - start];
      }
      return [false, nowMs() - start];
    }
    await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
  }
}

function statesOf(el: unknown): string[] {
  if (!veritePy(el)) return [];
  const it = iterPy(ou(get(el, "states"), []));
  if (it === null) throw new ErreurPython("TypeError", "object is not iterable");
  return it.map((s) => lowerPy(strPy(s)));
}

/** An element in a given state (`checked`, `enabled`…); one vision pass at the deadline. */
async function waitState(
  username: string,
  target: string,
  query: string,
  state: string,
  o: { timeoutMs: number; pollMs?: number },
): Promise<[boolean, number]> {
  const p = primitivesBureau();
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  const st = lowerPy(stripPy(state || ""));
  for (;;) {
    if (!probeOk(await p.probeTree(username, target))) {
      if (nowMs() >= deadline) return [false, nowMs() - start];
      await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
      continue;
    }
    const el = query ? await resolveElement(username, target, { query }) : null;
    if (st && statesOf(el).includes(st)) return [true, nowMs() - start];
    if (nowMs() >= deadline) {
      if (st && query) {
        await p.observe(username, target, {
          prompt: query,
          use_vision: true,
          use_tree: true,
          persist_frame: false,
        });
        if (statesOf(await resolveElement(username, target, { query })).includes(st))
          return [true, nowMs() - start];
      }
      return [false, nowMs() - start];
    }
    await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
  }
}

/** A count of elements (label containing `query`, role `role`) compared by `op`. */
async function waitCount(
  username: string,
  target: string,
  query: string,
  role: unknown,
  op: string,
  n: number,
  o: { timeoutMs: number; pollMs?: number },
): Promise<[boolean, number]> {
  const p = primitivesBureau();
  const start = nowMs();
  const deadline = start + Math.max(0, o.timeoutMs);
  const q = lowerPy(stripPy(query || ""));
  const r = lowerPy(stripPy(veritePy(role) ? strPy(role) : ""));
  for (;;) {
    const obs = await p.probeTree(username, target);
    if (!probeOk(obs)) {
      if (nowMs() >= deadline) return [false, nowMs() - start];
      await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
      continue;
    }
    let count = 0;
    for (const e of elementsOf(obs)) {
      if (!estDict(e)) continue;
      const label = lowerPy(strPy(ou(ou(get(e, "label"), get(e, "name")), "")));
      const elRole = lowerPy(strPy(ou(get(e, "role"), "")));
      if ((!q || label.includes(q)) && (!r || elRole === r)) count += 1;
    }
    if (countOk(count, op, n)) return [true, nowMs() - start];
    if (nowMs() >= deadline) return [false, nowMs() - start];
    await sleepMs(o.pollMs ?? ELEMENT_POLL_MS);
  }
}

/** Query of an expectation: `query`, else `value`, else the label or query of its anchor. */
export function expectQuery(expectation: unknown): string {
  let q = ou(get(expectation, "query"), get(expectation, "value"));
  if (!veritePy(q)) {
    const anchor = dictOr(get(expectation, "anchor"));
    q = ou(get(anchor, "label"), get(anchor, "query"));
  }
  return veritePy(q) ? strPy(q) : "";
}

/** Checks an expectation (`element`, `text`, `value`, `state`, `count`, `appear`, `window_ready`, `none`, else `stable`): [met, ms waited, detail]. */
export async function checkExpect(
  username: string,
  target: string,
  expectation: unknown,
  timeoutMs: number,
): Promise<[boolean, number, string]> {
  const e = dictOr(expectation);
  const kind = ou(get(e, "kind"), "stable");
  const q = expectQuery(e);
  if (kind === "none") return [true, 0, "none"];
  if (kind === "appear") {
    const [met, waited] = await waitAppear(username, target, { timeoutMs });
    return [met, waited, "appear"];
  }
  if (kind === "window_ready") {
    const aid = ou(get(dictOr(get(e, "anchor")), "auto_id"), "");
    const r = await primitivesBureau().waitWindow(username, target, {
      title_re: q && !veritePy(aid) ? echapperPy(q) : "",
      auto_id: aid,
      ready: true,
      timeout_ms: timeoutMs,
    });
    const met = estDict(r) && r["ok"] !== false && veritePy(lire(r, "found") ?? null);
    return [met, 0, `window_ready «${strPy(ou(aid, q))}»`];
  }
  if (kind === "element" || kind === "element_gone") {
    const [met, waited] = await waitElement(username, target, q, { present: kind === "element", timeoutMs });
    return [met, waited, `${kind} «${q}»`];
  }
  if (kind === "text" || kind === "text_gone") {
    const [met, waited] = await waitText(username, target, q, {
      present: kind === "text",
      cmp: expectCmp(e),
      timeoutMs,
    });
    return [met, waited, `${kind} «${q}»`];
  }
  if (kind === "value" || kind === "value_gone") {
    const expected = strPy(ou(get(e, "expected"), ""));
    const [met, waited] = await waitValue(username, target, q, expected, {
      present: kind === "value",
      cmp: expectCmp(e),
      timeoutMs,
    });
    return [met, waited, `${kind} «${q}»=«${expected}»`];
  }
  if (kind === "state") {
    const state = strPy(ou(get(e, "state"), ""));
    const [met, waited] = await waitState(username, target, q, state, { timeoutMs });
    return [met, waited, `state «${q}» ${state}`];
  }
  if (kind === "count") {
    const op = strPy(ou(get(e, "op"), "=="));
    let n: number;
    try {
      n = intPy(ou(get(e, "count"), 0));
    } catch (err) {
      if (!isConversionError(err)) throw err;
      n = 0;
    }
    const role = ou(get(e, "role"), "");
    const [met, waited] = await waitCount(username, target, q, role, op, n, { timeoutMs });
    return [met, waited, `count «${strPy(ou(q, ou(get(e, "role"), "*")))}» ${op}${n}`];
  }
  return [
    true,
    await waitStable(username, target, { timeoutMs: Math.min(timeoutMs, STABLE_CEILING_MS) }),
    "stable",
  ];
}
