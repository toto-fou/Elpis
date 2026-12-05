// SPDX-License-Identifier: MIT
/** packages/browser/test/service-schemas.test.ts — the schemas of what the package reads from outside: 10,000 seeded arbitrary values per parse function (result agrees with an independent description of the shape, never a throw, input never mutated), plus the forms that stopped being read and the forms that must survive. */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { brancherJournal, journalStderr, readEach, resetWarnThrottle } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { recordAction, recordInspection } from "../src/ax-actions";
import { axNodeRowSchema } from "../src/ax-rows-schema";
import { detectSessionUrl } from "../src/ax";
import { axExtractNodesFromInspect, ClientNavigateur, screenshotResult } from "../src/client";
import {
  parseAncestors,
  parseInspection,
  parsePageState,
  parseScreenshotReply,
  parseServiceError,
  parseSessionsList,
  parseSnapshot,
  parseStartReply,
} from "../src/service-reply-schema";
import {
  extractPwScreenshotUrl,
  getPwSessionOwner,
  pwVerbOf,
  trackPwSessionOwnership,
  unregisterPwSessionOwner,
} from "../src/session";
import { parseChatMessageText, parsePwToolResult, parseSessionId, parseVerb } from "../src/tool-call-schema";
import { jugeRelaisBac } from "../src/url";
import { urlCouranteDeSession } from "../src/url-session";

// ── Seeded generator ──

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const pick = <T>(r: Rng, l: readonly T[]): T => l[Math.floor(r() * l.length)] as T;
const TEXTS = [
  "",
  "abc",
  " go ",
  "http://a.example/",
  "shot_abcdef012345_4.png",
  "button",
  "7",
  "__proto__",
  "\u0000",
];
const NUMBERS = [0, 1, -1, 7, 1.5, 2 ** 53, Number.NaN, Number.POSITIVE_INFINITY, -0];

/** An arbitrary JSON-like value (also bigint, undefined, own `__proto__` keys). */
function arb(r: Rng, depth = 0): unknown {
  const k = Math.floor(r() * (depth > 2 ? 7 : 10));
  if (k === 0) return null;
  if (k === 1) return undefined;
  if (k === 2) return r() < 0.5;
  if (k === 3) return pick(r, NUMBERS);
  if (k === 4 || k === 6) return pick(r, TEXTS);
  if (k === 5) return BigInt(Math.floor(r() * 1e6));
  if (k === 7) return Array.from({ length: Math.floor(r() * 4) }, () => arb(r, depth + 1));
  const o: Record<string, unknown> = {};
  for (let i = Math.floor(r() * 4); i > 0; i--)
    Object.defineProperty(o, pick(r, ["a", "error", "url", "__proto__", "constructor"]), {
      value: arb(r, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  return o;
}

/** An object whose keys take a good value `p` of the time, an arbitrary one now and then. */
function shaped(r: Rng, goods: Record<string, () => unknown>, p = 0.45): unknown {
  const o: Record<string, unknown> = {};
  for (const [k, good] of Object.entries(goods)) {
    const t = r();
    if (t < p) o[k] = good();
    else if (t < p + 0.15) o[k] = arb(r, 1);
  }
  return o;
}
const anything = (r: Rng, goods: Record<string, () => unknown>, p = 0.45): unknown =>
  r() < 0.15 ? arb(r) : shaped(r, goods, p);

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const textOrAbsent = (v: unknown): boolean => v === undefined || typeof v === "string";
const positiveInteger = (v: unknown): boolean => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const fourTexts = (n: unknown): boolean =>
  isObject(n) && ["role", "type", "name", "text"].every((k) => typeof n[k] === "string");
const threeTexts = (n: unknown): boolean =>
  isObject(n) && ["tag", "role", "name"].every((k) => typeof n[k] === "string");
const sessionItem = (n: unknown): boolean =>
  isObject(n) &&
  typeof n["session_id"] === "string" &&
  typeof n["url"] === "string" &&
  textOrAbsent(n["origin"]) &&
  Number.isSafeInteger(n["tabs"]) &&
  Number.isSafeInteger(n["active_tab"]);

let warnings: string[] = [];
beforeEach(() => {
  warnings = [];
  resetWarnThrottle();
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
});
afterEach(() => brancherJournal(null));

const N = 10_000;

/** Runs `N` seeded values: the parse never throws, leaves its input alone, and agrees with `oracle` about whether it matches. */
function prove<T>(
  name: string,
  generate: (r: Rng) => unknown,
  read: (v: unknown) => T,
  oracle: (v: unknown) => boolean,
  check?: (result: NonNullable<T>, v: unknown) => void,
): void {
  it(`${name}: ${N} arbitrary values`, () => {
    const r = mulberry32(name.length * 7919);
    let accepted = 0;
    for (let i = 0; i < N; i++) {
      const v = generate(r);
      const before = structuredClone(v);
      const output = read(v);
      expect(v).toEqual(before);
      const expected = oracle(v);
      expect(output !== null && output !== undefined, `${name} #${i}`).toBe(expected);
      if (expected) {
        accepted++;
        check?.(output as NonNullable<T>, v);
      }
    }
    expect(accepted, "the generator reaches the accepted shape").toBeGreaterThan(N / 100);
  });
}

describe("replies of the browser service", () => {
  prove(
    "parseServiceError",
    (r) =>
      anything(r, {
        error: () => pick(r, TEXTS),
        code: () => pick(r, TEXTS),
        fix: () => pick(r, TEXTS),
        tab_hint: () => pick(r, TEXTS),
        active_tab: () => 1,
      }),
    parseServiceError,
    (v) =>
      isObject(v) &&
      typeof v["error"] === "string" &&
      textOrAbsent(v["code"]) &&
      textOrAbsent(v["fix"]) &&
      textOrAbsent(v["tab_hint"]),
  );
  prove(
    "parsePageState",
    (r) => anything(r, { error: () => pick(r, TEXTS), url: () => pick(r, TEXTS), page: () => ({ a: 1 }) }),
    parsePageState,
    (v) => isObject(v) && textOrAbsent(v["error"]) && textOrAbsent(v["url"]),
  );
  prove(
    "parseSnapshot",
    (r) => anything(r, { url: () => pick(r, TEXTS), title: () => "t" }),
    parseSnapshot,
    (v) => isObject(v) && typeof v["url"] === "string",
  );
  prove(
    "parseScreenshotReply",
    (r) =>
      anything(r, {
        screenshot: () => pick(r, [...TEXTS, null]),
        screenshot_step: () => pick(r, [1, 2, 9, 0, -1]),
        elements: () => [{ a: 1 }],
      }),
    parseScreenshotReply,
    (v) =>
      isObject(v) &&
      (v["screenshot"] === undefined || v["screenshot"] === null || typeof v["screenshot"] === "string") &&
      (v["screenshot_step"] === undefined || positiveInteger(v["screenshot_step"])) &&
      (v["elements"] === undefined || Array.isArray(v["elements"])),
    (reply, v) => {
      if (isObject(v) && Array.isArray(v["elements"])) expect(reply.raw["elements"]).toBe(v["elements"]);
    },
  );
  prove(
    "parseInspection",
    (r) =>
      anything(r, {
        interactives: () =>
          Array.from({ length: Math.floor(r() * 4) }, () =>
            anything(
              r,
              { role: () => pick(r, TEXTS), type: () => "t", name: () => pick(r, TEXTS), text: () => "x" },
              0.9,
            ),
          ),
      }),
    parseInspection,
    (v) => isObject(v) && Array.isArray(v["interactives"]),
    (parsed, v) => {
      const list = (v as { interactives: unknown[] }).interactives;
      expect(parsed.items.length).toBe(list.filter(fourTexts).length);
      expect(parsed.complete).toBe(parsed.items.length === list.length);
    },
  );
  prove(
    "parseStartReply",
    (r) =>
      anything(r, {
        session_id: () => pick(r, TEXTS),
        sid: () => pick(r, TEXTS),
        ok: () => r() < 0.5,
        error: () => pick(r, TEXTS),
        status: () => "started",
      }),
    parseStartReply,
    (v) =>
      isObject(v) &&
      textOrAbsent(v["session_id"]) &&
      textOrAbsent(v["sid"]) &&
      (v["ok"] === undefined || typeof v["ok"] === "boolean") &&
      textOrAbsent(v["error"]),
  );
  prove(
    "parseSessionsList",
    (r) =>
      anything(r, {
        sessions: () =>
          Array.from({ length: Math.floor(r() * 4) }, () =>
            anything(
              r,
              {
                session_id: () => pick(r, TEXTS),
                url: () => pick(r, TEXTS),
                origin: () => pick(r, TEXTS),
                tabs: () => pick(r, NUMBERS),
                active_tab: () => pick(r, NUMBERS),
                idle_sec: () => 3,
              },
              0.9,
            ),
          ),
        count: () => 1,
      }),
    parseSessionsList,
    (v) => isObject(v) && Array.isArray(v["sessions"]),
    (parsed, v) => {
      const list = (v as { sessions: unknown[] }).sessions;
      const readable = list.filter(sessionItem);
      expect(parsed.sessions.map((s) => s.raw)).toEqual(readable);
      expect(parsed.complete).toBe(readable.length === list.length);
    },
  );

  it("start and sessions replies as the service and the client send them", () => {
    expect(
      parseStartReply({ status: "started", session_id: "abc", url: "https://a.example/", title: "" })?.fields,
    ).toEqual({ session_id: "abc" });
    expect(
      parseStartReply({ status: "reused", reused: true, session_id: "abc", tab_index: 1, total_tabs: 2 })
        ?.fields,
    ).toEqual({ session_id: "abc" });
    const conflict = {
      ok: false,
      error: "session_options_need_new_session",
      message: "A session is already open for this account",
      fix: "Start again with isolated=true",
      ignored_options: ["viewport"],
      session_id: "abc",
    };
    expect(parseStartReply(conflict)?.fields).toEqual({
      ok: false,
      error: conflict.error,
      session_id: "abc",
    });
    expect(parseStartReply({ sid: "old" })?.fields).toEqual({ sid: "old" });
    expect(parseStartReply({ session_id: 5 })).toBeNull();
    const item = {
      session_id: "abc",
      owner: "u_1",
      idle_sec: 3,
      age_sec: 9,
      url: "https://a.example/",
      tabs: 2,
      active_tab: 1,
      ttl_remaining_sec: 1700,
      isolated: true,
    };
    const list = parseSessionsList({ count: 2, sessions: [item, { session_id: "x", url: "?", tabs: "2" }] });
    expect(list?.complete).toBe(false);
    expect(list?.sessions.map((s) => s.fields)).toEqual([
      { session_id: "abc", url: "https://a.example/", tabs: 2, active_tab: 1 },
    ]);
    expect(list?.sessions[0]?.raw).toEqual(item);
    expect(parseSessionsList({ count: 0 })).toBeNull();
  });

  it("parseAncestors: 10,000 arbitrary values, odd items skipped, never a throw", () => {
    const r = mulberry32(5);
    for (let i = 0; i < N; i++) {
      const v =
        r() < 0.2
          ? arb(r)
          : Array.from({ length: Math.floor(r() * 4) }, () =>
              anything(
                r,
                { tag: () => pick(r, TEXTS), role: () => pick(r, TEXTS), name: () => pick(r, TEXTS) },
                0.9,
              ),
            );
      const before = structuredClone(v);
      const out = parseAncestors(v);
      expect(v).toEqual(before);
      expect(out.length, `#${i}`).toBe(Array.isArray(v) ? v.filter(threeTexts).length : 0);
    }
  });

  it("readers built on them never throw and give the declared shapes", () => {
    const r = mulberry32(4242);
    for (let i = 0; i < N; i++) {
      const v = anything(r, {
        screenshot: () => "a.png",
        screenshot_step: () => 3,
        error: () => "x",
        elements: () => [1],
        interactives: () => [{ role: "a", type: "b", name: "", text: "t" }],
      });
      const nodes = axExtractNodesFromInspect(v);
      for (const n of nodes?.nodes ?? []) expect(n.role !== "" && typeof n.name === "string").toBe(true);
      const s = screenshotResult(v);
      expect(s === v || (isObject(s) && (s["ok"] === true || s["error"] === "invalid_response"))).toBe(true);
    }
  });
});

describe("tool calls and results", () => {
  it(`parseVerb: ${N} arbitrary values`, () => {
    const r = mulberry32(17);
    for (let i = 0; i < N; i++) {
      const v = anything(r, { action: () => pick(r, TEXTS), do: () => pick(r, TEXTS), op: () => null });
      const before = structuredClone(v);
      const verb = parseVerb(["action", "do"], v);
      expect(v).toEqual(before);
      const o = isObject(v) ? v : null;
      const conforming =
        o !== null &&
        ["action", "do"].every((k) => o[k] === undefined || o[k] === null || typeof o[k] === "string");
      const first = conforming
        ? ["action", "do"].map((k) => o[k]).find((x) => typeof x === "string" && x.trim() !== "")
        : undefined;
      expect(verb, `#${i}`).toBe(typeof first === "string" ? first.trim() : "");
    }
  });
  it(`parseSessionId: ${N} arbitrary values`, () => {
    const r = mulberry32(23);
    for (let i = 0; i < N; i++) {
      const v = anything(r, { session_id: () => pick(r, [...TEXTS, null]), sid: () => "abcdefgh1" });
      const before = structuredClone(v);
      const id = parseSessionId(v);
      expect(v).toEqual(before);
      const s = isObject(v) ? v["session_id"] : undefined;
      expect(id, `#${i}`).toBe(typeof s === "string" && s !== "" ? s : null);
    }
  });
  prove(
    "parsePwToolResult",
    (r) => {
      const v = anything(r, {
        session_id: () => pick(r, TEXTS),
        ok: () => r() < 0.5,
        error: () => pick(r, TEXTS),
        screenshot: () => pick(r, [...TEXTS, null, { screenshot_path: "/a", screenshot_file: "f.png" }]),
        screenshot_step: () => pick(r, [1, 5, 0, -2]),
        vision_screenshot: () => "v.jpg",
      });
      return r() < 0.1
        ? "{broken"
        : JSON.stringify(v, (_k, x: unknown) => (typeof x === "bigint" ? Number(x) : x));
    },
    (v) => parsePwToolResult(v as string, "result"),
    (t) => {
      let d: unknown;
      try {
        d = JSON.parse(t as string);
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
        return false;
      }
      const shot = isObject(d) ? d["screenshot"] : undefined;
      const failureShot =
        isObject(shot) && textOrAbsent(shot["screenshot_path"]) && textOrAbsent(shot["screenshot_file"]);
      return (
        isObject(d) &&
        textOrAbsent(d["session_id"]) &&
        (d["ok"] === undefined || typeof d["ok"] === "boolean") &&
        textOrAbsent(d["error"]) &&
        (shot === undefined || shot === null || typeof shot === "string" || failureShot) &&
        (d["screenshot_step"] === undefined || positiveInteger(d["screenshot_step"])) &&
        textOrAbsent(d["vision_screenshot"])
      );
    },
  );
  it(`parseChatMessageText: ${N} arbitrary values`, () => {
    const r = mulberry32(31);
    for (let i = 0; i < N; i++) {
      const v = anything(r, { role: () => "tool", content: () => pick(r, [...TEXTS, null]) });
      const before = structuredClone(v);
      const t = parseChatMessageText(v);
      expect(v).toEqual(before);
      expect(t === undefined, `#${i}`).toBe(!isObject(v));
      expect(t).toBe(
        isObject(v) && typeof v["content"] === "string" ? v["content"] : isObject(v) ? null : undefined,
      );
    }
  });
  it("only own properties are read", () => {
    const inherited = (o: Record<string, unknown>): unknown => Object.create(o) as unknown;
    expect(parseSessionId(inherited({ session_id: "abcdef012345" }))).toBeNull();
    expect(parseVerb(["action"], inherited({ action: "go" }))).toBe("");
    expect(pwVerbOf("pw_session", inherited({ action: "start" }))).toBe("");
    expect(parseChatMessageText(inherited({ content: "x" }))).toBeUndefined();
    expect(parseSessionId({ session_id: "abcdef012345" })).toBe("abcdef012345");
  });
  it("a call that names two different valid ids reads session_id; sid is not an argument", () => {
    const data = '{"screenshot_step": 3}';
    const r = extractPwScreenshotUrl("pw_page", { session_id: "abcdef012345", sid: "zzzzzzzzzzzz" }, data, 1);
    expect(r).toMatchObject({ session_id: "abcdef012345" });
    expect(extractPwScreenshotUrl("pw_page", { sid: "abcdef012345" }, data, 1)).toBeNull();
    expect(extractPwScreenshotUrl("pw_page", { session_id: 5, sid: "abcdef012345" }, data, 1)).toBeNull();
    expect(extractPwScreenshotUrl("pw_page", { session_id: "", sid: "abcdef012345" }, data, 1)).toBeNull();
  });
  it("chat messages: parts, nothing and non-text content mean no text, a non-object stops", () => {
    expect(parseChatMessageText({ content: "x" })).toBe("x");
    for (const c of [[{ type: "image" }], null, 5, { a: 1 }, undefined])
      expect(parseChatMessageText({ content: c })).toBeNull();
    for (const bad of [5, null, "x", [1]]) expect(parseChatMessageText(bad)).toBeUndefined();
  });
  it("detectSessionUrl keeps scanning past a message whose content is not text", async () => {
    const read = async (id: string): Promise<string | null> => `http://current.example/${id}`;
    const withSession = { role: "tool", content: '{"session_id": "abcdef012345"}' };
    expect(await detectSessionUrl([withSession, { role: "assistant", content: 5 }], "alice", read)).toBe(
      "http://current.example/abcdef012345",
    );
    expect(
      await detectSessionUrl(
        [withSession, { role: "assistant", content: [{ type: "text" }] }],
        "alice",
        read,
      ),
    ).toBe("http://current.example/abcdef012345");
    expect(await detectSessionUrl([withSession, 5], "alice", read)).toBeNull();
  });
  it("a failure result carries its capture paths: read without a warning, never taken for a file name", () => {
    const text =
      '{"ok": false, "error": "click_failed", "screenshot": {"screenshot_path": "/a/b.png", "screenshot_file": "b.png"}}';
    expect(parsePwToolResult(text, "tool result")).not.toBeNull();
    expect(warnings).toEqual([]);
    expect(extractPwScreenshotUrl("pw_page", { session_id: "abcdef012345" }, text, 1)).toBeNull();
    const reply = {
      error: "click_failed",
      screenshot: { screenshot_path: "/a/b.png", screenshot_file: "b.png" },
    };
    expect(screenshotResult(reply)).toBe(reply);
  });
});

describe("AX rows", () => {
  const goods = (r: Rng): Record<string, () => unknown> => ({
    id: () => pick(r, [1, 2, 7]),
    path: () => pick(r, TEXTS),
    parent_id: () => pick(r, [1, null]),
    node_type: () => "element",
    region_tag: () => pick(r, [null, "main"]),
    role: () => "button",
    name: () => pick(r, TEXTS),
    node_key: () => "k",
    verified_count: () => pick(r, [0, 3]),
    last_ok: () => pick(r, [1.5, null]),
    stale: () => pick(r, [0, 1, 2, true]),
  });
  const oracle = (l: unknown): boolean =>
    isObject(l) &&
    Number.isSafeInteger(l["id"]) &&
    typeof l["path"] === "string" &&
    (l["parent_id"] === null || Number.isSafeInteger(l["parent_id"])) &&
    ["node_type", "role", "name", "node_key"].every((k) => typeof l[k] === "string") &&
    (l["region_tag"] === null || typeof l["region_tag"] === "string") &&
    Number.isSafeInteger(l["verified_count"]) &&
    (l["last_ok"] === null || (typeof l["last_ok"] === "number" && Number.isFinite(l["last_ok"]))) &&
    (l["stale"] === 0 || l["stale"] === 1);
  it(`readEach on rows: ${N} arbitrary rows, a row that does not match is skipped and traced`, () => {
    const r = mulberry32(99);
    const rows = Array.from({ length: N }, () =>
      r() < 0.5 ? anything(r, goods(r), 0.9) : anything(r, goods(r)),
    );
    const before = structuredClone(rows);
    const output = readEach(axNodeRowSchema, rows, "[test] row");
    expect(rows).toEqual(before);
    expect(output.length).toBe(rows.filter(oracle).length);
    expect(output.length).toBeGreaterThan(N / 100);
    for (const row of output) expect(typeof row.stale).toBe("boolean");
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.join("\n")).not.toContain("__proto__");
  });
});

// ── Forms that stopped being read, forms that must survive ──

describe("what the readers do with odd input", () => {
  let dir = "";
  let server: Server;
  let socket = "";
  let reply = { status: 200, text: "{}" };
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "elpis-nav-schemas-"));
    socket = join(dir, "s.sock");
    server = createServer((_req, res) => {
      res.writeHead(reply.status, { "content-type": "application/json" });
      res.end(reply.text);
    });
    await new Promise<void>((done) => server.listen(socket, done));
    process.env["PW_OWNERS_DIR"] = join(dir, "owners");
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
    rmSync(dir, { recursive: true, force: true });
    delete process.env["PW_OWNERS_DIR"];
  });
  const service = (): { socket: string; jeton: string } => ({ socket, jeton: "" });

  it("an error body that is not JSON gives the generic envelope and one warning that omits the body", async () => {
    reply = { status: 500, text: "{secret-body" };
    const r = await new ClientNavigateur({ owner: "alice", service: service(), delaiS: 5 }).req("GET", "/x");
    expect(r).toMatchObject({ ok: false, error: "service_error", message: "Playwright error (500)" });
    expect(warnings).toHaveLength(1);
    expect(warnings.join("\n")).not.toContain("secret-body");
  });

  it("an error body whose fields have another type is malformed: generic envelope, issue path traced, no value", async () => {
    reply = { status: 500, text: '{"error": "boom", "code": 7, "fix": "SECRET-TEXT"}' };
    const r = await new ClientNavigateur({ owner: "alice", service: service(), delaiS: 5 }).req("GET", "/x");
    expect(r).toMatchObject({ error: "service_error", message: "Playwright error (500)" });
    expect(warnings.join("\n")).toContain("code");
    expect(warnings.join("\n")).not.toContain("boom");
  });

  it("the session URL is the url of the snapshot; a current_url alone is not read", async () => {
    reply = { status: 200, text: '{"url": "http://a.example/"}' };
    expect(await urlCouranteDeSession(service(), "alice", "abcdefgh1")).toBe("http://a.example/");
    reply = { status: 200, text: '{"current_url": "http://c.example/"}' };
    expect(await urlCouranteDeSession(service(), "alice", "abcdefgh1")).toBeNull();
    reply = { status: 200, text: '{"url": ""}' };
    expect(await urlCouranteDeSession(service(), "alice", "abcdefgh1")).toBeNull();
  });

  it("a start result names its session by session_id only", async () => {
    await unregisterPwSessionOwner("SESSIONBBB1");
    await trackPwSessionOwnership("pw_session", { action: "start" }, '{"sid": "SESSIONBBB1"}', "alice");
    expect(await getPwSessionOwner("SESSIONBBB1")).toBeNull();
    await trackPwSessionOwnership(
      "pw_session",
      { action: "start" },
      '{"session_id": "SESSIONBBB1"}',
      "alice",
    );
    expect(await getPwSessionOwner("SESSIONBBB1")).toBe("alice");
    await unregisterPwSessionOwner("SESSIONBBB1");
  });

  it("an inspection that cannot be read is not 'no node': nothing is recorded and no stale node is deleted", async () => {
    expect(axExtractNodesFromInspect({})).toBeNull();
    expect(axExtractNodesFromInspect(null)).toBeNull();
    expect(axExtractNodesFromInspect({ interactives: [] })).toEqual({ nodes: [], complete: true });
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      await t.base.run(
        "INSERT INTO ax_nodes (site, path, parent_id, node_type, region_tag, role, name, node_key, verified_count, last_ok, stale) VALUES ('s.example', '/p', NULL, 'element', 'body', 'button', 'OK', 'button:ok', 5, 1, 1)",
      );
      expect(await recordInspection(t.base, "https://s.example/p", null)).toEqual({ revived: 0, deleted: 0 });
      expect((await t.base.all("SELECT id FROM ax_nodes")).length).toBe(1);
      expect(
        await recordInspection(t.base, "https://s.example/p", {
          nodes: [{ role: "button", name: "OK" }],
          complete: true,
        }),
      ).toEqual({ revived: 1, deleted: 0 });
      await t.base.run("UPDATE ax_nodes SET stale = 1");
      const partial = axExtractNodesFromInspect({ interactives: [{ role: 1 }] });
      expect(partial).toEqual({ nodes: [], complete: false });
      expect(await recordInspection(t.base, "https://s.example/p", partial)).toEqual({
        revived: 0,
        deleted: 0,
      });
      expect((await t.base.all("SELECT id FROM ax_nodes")).length).toBe(1);
    } finally {
      await t.fermer();
    }
  });

  it("odd items of the page are skipped one by one, the others are kept", async () => {
    const good = { role: "button", type: "button", name: "Go", text: "Go" };
    expect(axExtractNodesFromInspect({ interactives: [5, good, { role: 1 }, null, "x"] })).toEqual({
      nodes: [{ role: "button", name: "Go" }],
      complete: false,
    });
    expect(warnings.length).toBeGreaterThan(0);
    const t = ouvrirBaseDeTest("sqlite");
    try {
      await initialiserBase(t.base);
      const a = {
        url: "https://s.example/p",
        role: "link",
        name: "Plat",
        result: { ok: true },
        locatorKw: { css: "a" },
      };
      expect(
        await recordAction(t.base, {
          ...a,
          ancestors: ["x", { tag: "nav", role: "navigation", name: "Menu" }, 5],
        }),
      ).toBe("saved");
      const nodes = await t.base.all<{ node_key: string }>("SELECT node_key FROM ax_nodes ORDER BY id");
      expect(nodes.map((n) => n.node_key)).toEqual(["navigation:menu", "link:plat"]);
      expect(await recordAction(t.base, { ...a, ancestors: null })).toBe("saved");
      expect(await recordAction(t.base, { ...a, ancestors: "nope" })).toBe("saved");
    } finally {
      await t.fermer();
    }
  });

  it("a network profile whose mode is none of none, bridge, allowlist_ip is refused like none, with the same text", async () => {
    const judge = (mode: unknown): ReturnType<typeof jugeRelaisBac> =>
      jugeRelaisBac(() => ({ id: "web", mode, ips: [], domains: [], ports: [] }) as never, {
        allowlist: [],
        resoudre: async () => ["93.184.216.34"],
      });
    const refusal = await judge("none")("example.org", 443);
    expect(refusal.ok).toBe(false);
    for (const mode of ["BRIDGE", 5, null, undefined, ["bridge"], "open"])
      expect(await judge(mode)("example.org", 443)).toEqual(refusal);
    expect((await judge("bridge")("example.org", 443)).ok).toBe(true);
  });
});
