// SPDX-License-Identifier: MIT
/** packages/browser/test/characterization-inputs.test.ts — how the package reads the replies of the browser service, tool calls and results, chat messages, AX rows and network profiles today; each field is tried in the same forms and the outcomes are grouped (one expected value per outcome). */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { adresseIpOuNul, brancherJournal, journalStderr } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { parseConfigFile } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  detectSessionUrl,
  findPath,
  loadDomTree,
  recordAction,
  recordInspection,
  searchNodes,
  siteSignal,
} from "../src";
import {
  axExtractNodesFromInspect,
  ClientNavigateur,
  refusSessionDAutrui,
  screenshotResult,
} from "../src/client";
import {
  extractPwScreenshotUrl,
  extractPwVisionCapture,
  getPwSessionOwner,
  pwOwnerPath,
  pwVerbOf,
  registerPwSessionOwner,
  trackPwSessionOwnership,
  unregisterPwSessionOwner,
} from "../src/session";
import { jugeRelaisBac } from "../src/url";
import type { HoteNavigateur } from "../src/url";
import { urlCouranteDeSession } from "../src/url-session";

// ── Harness: PROBE_OUT=<file> records the outcomes; otherwise they are compared with EXPECTED (grouped by outcome) ──

const ABSENT = Symbol("absent");
const PROBE = process.env["PROBE_OUT"];
const recorded: Record<string, string> = {};
const seen = new Set<string>();

const show = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x === undefined
      ? "__undefined__"
      : typeof x === "bigint"
        ? `${x}n`
        : typeof x === "number" && !Number.isFinite(x)
          ? String(x)
          : x,
  );

/** Runs one case `<group>/<label>`; the group's outcomes are listed in EXPECTED (the usual one, then the labels that differ). */
async function pin(id: string, produce: () => unknown): Promise<void> {
  let out: string;
  try {
    out = show(await produce());
  } catch (e) {
    out = `throws ${(e as Error).constructor.name}: ${(e as Error).message}`;
  }
  if (PROBE !== undefined) {
    recorded[id] = out;
    return;
  }
  const cut = id.lastIndexOf("/");
  const group = EXPECTED[id.slice(0, cut)];
  const label = id.slice(cut + 1);
  seen.add(id);
  const expected =
    group === undefined
      ? undefined
      : (Object.entries(group[1]).find(([, l]) => l.includes(label))?.[0] ?? group[0]);
  expect(out, id).toBe(expected);
}

const FORMS: [string, unknown][] = [
  ["absent", ABSENT],
  ["null", null],
  ["string", "abc"],
  ["number", 7],
  ["zero", 0],
  ["float", 1.5],
  ["true", true],
  ["false", false],
  ["empty", ""],
  ["array", ["x"]],
  ["object", { a: 1 }],
];
const forms = (normal: unknown): [string, unknown][] => [["normal", normal], ...FORMS];
const withField = (base: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> => {
  const o = { ...base };
  if (value === ABSENT) delete o[key];
  else o[key] = value;
  return o;
};
/** Every field of `base` in every form; the case id is `<group>/<field>/<form>`. */
async function grid(
  group: string,
  base: Record<string, unknown>,
  fn: (o: Record<string, unknown>) => unknown,
): Promise<void> {
  for (const key of Object.keys(base))
    for (const [label, value] of forms(base[key]))
      await pin(`${group}/${key}/${label}`, () => fn(withField(base, key, value)));
}
const PROTO = JSON.parse(
  '{"__proto__": {"error": "inherited", "action": "inherited"}, "constructor": 5}',
) as Record<string, unknown>;

// ── Fake browser service ──

let dir = "";
let server: Server;
let socket = "";
let rep = { status: 200, text: "{}" };
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "elpis-nav-caract-"));
  socket = join(dir, "s.sock");
  server = createServer((_req, res) => {
    res.writeHead(rep.status, { "content-type": "application/json" });
    res.end(rep.text);
  });
  await new Promise<void>((fin) => server.listen(socket, fin));
  process.env["PW_OWNERS_DIR"] = join(dir, "owners");
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((fin) => server.close(() => fin()));
  rmSync(dir, { recursive: true, force: true });
  delete process.env["PW_OWNERS_DIR"];
});
const svc = (): { socket: string; jeton: string } => ({ socket, jeton: "" });
const client = (): ClientNavigateur => new ClientNavigateur({ owner: "alice", service: svc(), delaiS: 5 });
const reply = (status: number, body: unknown): void => {
  rep = { status, text: typeof body === "string" ? body : show(body) };
};
let warnings: string[] = [];
beforeEach(() => {
  warnings = [];
  brancherJournal((d) => ({ ...journalStderr(d), warn: (...a: unknown[]) => warnings.push(a.join(" ")) }));
});
afterEach(() => brancherJournal(null));

// ── 1. Error reply of the service ──

describe("error reply read by req", () => {
  const body = {
    error: "boom",
    code: "my_code",
    fix: "do x",
    tab_hint: "on tab 2",
    active_tab: 1,
    total_tabs: 2,
    suggestions: ["a"],
  };
  it("each field in each form, status 500", async () => {
    await grid("req500", body, async (o) => (reply(500, o), client().req("GET", "/x")));
  });
  it("error and code on other statuses", async () => {
    for (const status of [404, 410, 200])
      for (const key of ["error", "code"])
        for (const [label, value] of forms(body[key as "error" | "code"]))
          await pin(
            `req${status}/${key}/${label}`,
            async () => (reply(status, withField(body, key, value)), client().req("GET", "/x")),
          );
  });
  it("whole bodies", async () => {
    const bodies: [string, string][] = [
      ["array", "[1,2]"],
      ["string", '"boom"'],
      ["number", "7"],
      ["null", "null"],
      ["empty", ""],
      ["broken", "{broken"],
      ["proto-own", '{"__proto__": {"error": "inherited"}, "error": "boom", "code": "c1"}'],
      ["proto-only", '{"__proto__": {"error": "inherited", "code": "c2"}}'],
      ["constructor", '{"constructor": 5, "error": "boom", "code": "c3"}'],
      [
        "context",
        '{"error":"boom","code":"c4","ok":true,"status":"x","owner":"o","message":"m","extra":{"k":1.0}}',
      ],
    ];
    for (const status of [500, 200, 404])
      for (const [label, text] of bodies)
        await pin(`reqbody${status}/${label}`, async () => (reply(status, text), client().req("GET", "/x")));
  });
});

// ── 2. Snapshots: page observation after an action, current url ──

describe("snapshot and result read by finishAct, axGetCurrentUrl, urlCouranteDeSession", () => {
  it("finishAct", async () => {
    for (const [label, value] of forms("boom")) {
      await pin(
        `finishAct-snapshot-error/${label}`,
        async () => (
          reply(200, withField({ page: 1 }, "error", value)),
          client().finishAct({ ok: true }, "s1", true)
        ),
      );
      await pin(
        `finishAct-result-error/${label}`,
        async () => (
          reply(200, { page: 1 }),
          client().finishAct(withField({ ok: true }, "error", value), "s1", true)
        ),
      );
    }
    for (const [label, snap] of [
      ["array", "[1]"],
      ["string", '"x"'],
      ["null", "null"],
      ["broken", "{x"],
    ] as const)
      await pin(
        `finishAct-snapshot-body/${label}`,
        async () => (reply(200, snap), client().finishAct({ ok: true }, "s1", true)),
      );
    for (const [label, result] of [
      ["array", [1]],
      ["string", "x"],
      ["null", null],
      ["number", 5],
    ] as const)
      await pin(
        `finishAct-result-type/${label}`,
        async () => (reply(200, { page: 1 }), client().finishAct(result, "s1", true)),
      );
  });
  it("urls", async () => {
    for (const [label, value] of forms("http://a.example/")) {
      await pin(
        `axGetCurrentUrl/${label}`,
        async () => (reply(200, withField({ url: "x" }, "url", value)), client().axGetCurrentUrl("s1")),
      );
      await pin(
        `urlCouranteDeSession-url/${label}`,
        async () => (
          reply(200, withField({ current_url: "http://c.example/" }, "url", value)),
          urlCouranteDeSession(svc(), "alice", "abcdefgh1")
        ),
      );
      await pin(
        `urlCouranteDeSession-current_url/${label}`,
        async () => (
          reply(200, withField({ url: "" }, "current_url", value)),
          urlCouranteDeSession(svc(), "alice", "abcdefgh1")
        ),
      );
    }
    for (const [label, text, status] of [
      ["array", "[1]", 200],
      ["null", "null", 200],
      ["string", '"http://s.example/"', 200],
      ["broken", "{x", 200],
      ["empty", "", 200],
      ["status-500", '{"url":"http://a.example/"}', 500],
      ["proto", '{"__proto__": {"url": "http://p.example/"}}', 200],
    ] as const) {
      await pin(
        `urlCouranteDeSession-body/${label}`,
        async () => (reply(status, text), urlCouranteDeSession(svc(), "alice", "abcdefgh1")),
      );
      await pin(
        `axGetCurrentUrl-body/${label}`,
        async () => (reply(status, text), client().axGetCurrentUrl("s1")),
      );
    }
  });
});

// ── 3. Screenshot and inspection replies ──

describe("screenshot and inspection replies", () => {
  it("screenshotResult", async () => {
    const base = {
      screenshot: "shot_abc_1.png",
      screenshot_step: 3,
      elements: [{ a: 1 }],
      error: ABSENT,
    };
    await grid("screenshotResult", base, (o) =>
      screenshotResult(withField(o, "error", o["error"]), { target: "t" }),
    );
    for (const [label, value] of forms({ screenshot: "x.png" }))
      await pin(`screenshotResult-whole/${label}`, () =>
        screenshotResult(value === ABSENT ? undefined : value),
      );
    await pin("screenshotResult-whole/proto", () => screenshotResult(PROTO));
  });
  it("axExtractNodesFromInspect", async () => {
    const item = { role: "button", type: "button", name: "Go", text: "Go" };
    for (const key of Object.keys(item))
      for (const [label, value] of forms(item[key as keyof typeof item]))
        await pin(`axExtract-item-${key}/${label}`, () =>
          axExtractNodesFromInspect({ interactives: [withField(item, key, value)] }),
        );
    for (const [label, value] of forms([item]))
      await pin(`axExtract-interactives/${label}`, () =>
        axExtractNodesFromInspect(withField({}, "interactives", value)),
      );
    for (const [label, value] of forms({ interactives: [item] }))
      await pin(`axExtract-whole/${label}`, () =>
        axExtractNodesFromInspect(value === ABSENT ? undefined : value),
      );
    await pin("axExtract-whole/proto", () => axExtractNodesFromInspect(PROTO));
    await pin("axExtract-items/mixed", () =>
      axExtractNodesFromInspect({ interactives: [5, null, "x", [1], item] }),
    );
  });
});

// ── 4. Tool calls and tool results seen by the session tracker (security: session ownership) ──

describe("session ownership readers", () => {
  const SID_A = "SESSIONAAA1";
  const SID_B = "SESSIONBBB1";
  it("pwVerbOf", async () => {
    for (const tool of ["pw_session", "pw_act", "pw_page", "unknown_tool", "constructor", "__proto__"])
      for (const key of ["action", "do", "op"])
        for (const [label, value] of forms("go"))
          await pin(`pwVerbOf-${tool}-${key}/${label}`, () => pwVerbOf(tool, withField({}, key, value)));
    for (const [label, value] of forms({ action: "go" }))
      await pin(`pwVerbOf-args/${label}`, () => pwVerbOf("pw_session", value === ABSENT ? undefined : value));
    await pin("pwVerbOf-args/proto", () => pwVerbOf("pw_page", PROTO));
    await pin("pwVerbOf-args/second-alias", () => pwVerbOf("pw_act", { action: 5, do: " go " }));
    await pin("pwVerbOf-args/blank-first", () => pwVerbOf("pw_act", { action: "  ", do: " go " }));
  });
  it("a session id of any form: path, owner lookup, refusal", async () => {
    const ids: [string, unknown][] = [
      ...forms("abcdefgh1"),
      ["traversal", "../etc/passwd1"],
      ["spaces", " abcdefgh1 "],
      ["long", "a".repeat(65)],
      ["number8", 12345678],
    ];
    for (const [label, value] of ids) {
      const v = value === ABSENT ? undefined : value;
      if (typeof v === "string") {
        await pin(`pwOwnerPath/${label}`, () => pwOwnerPath(v)?.split("/").at(-1) ?? null);
        await pin(`getPwSessionOwner/${label}`, () => getPwSessionOwner(v));
      }
      await pin(`refusSessionDAutrui/${label}`, () => refusSessionDAutrui(v, "alice"));
    }
    await registerPwSessionOwner("12345678", "alice");
    await pin("refusSessionDAutrui-registered-text-id/number8", () => refusSessionDAutrui(12345678, "alice"));
    await unregisterPwSessionOwner("12345678");
  });
  it("trackPwSessionOwnership", async () => {
    const reset = async (): Promise<void> => {
      await unregisterPwSessionOwner(SID_A);
      await unregisterPwSessionOwner(SID_B);
    };
    const follow = async (args: unknown, result: unknown, before = false): Promise<unknown> => {
      await reset();
      if (before) await registerPwSessionOwner(SID_A, "alice");
      await trackPwSessionOwnership("pw_session", args, result, "alice");
      const s = [await getPwSessionOwner(SID_A), await getPwSessionOwner(SID_B)];
      await reset();
      return s;
    };
    for (const key of ["session_id", "sid"])
      for (const [label, value] of forms(SID_B))
        await pin(`track-start-${key}/${label}`, () =>
          follow(
            { action: "start" },
            show(withField({ session_id: "x".repeat(9), sid: "y".repeat(9) }, key, value)),
          ),
        );
    for (const key of ["ok", "error"])
      for (const [label, value] of forms(key === "ok" ? true : ""))
        await pin(`track-stop-${key}/${label}`, () =>
          follow({ action: "stop", session_id: SID_A }, show(withField({}, key, value)), true),
        );
    for (const [label, value] of forms(SID_A))
      await pin(`track-stop-args-session_id/${label}`, () =>
        follow(withField({ action: "stop" }, "session_id", value), show({ ok: true }), true),
      );
    for (const [label, value] of forms({ action: "start" }))
      await pin(`track-args/${label}`, () =>
        follow(value === ABSENT ? undefined : value, show({ session_id: SID_B })),
      );
    for (const [label, result] of [
      ["undefined", undefined],
      ["null", null],
      ["empty", ""],
      ["object", { ok: true }],
      ["number", 5],
      ["json-array", "[1]"],
      ["json-null", "null"],
      ["broken", "{x"],
      ["proto", `{"__proto__": {"session_id": "${SID_B}"}}`],
    ] as const) {
      await pin(`track-result-start/${label}`, () => follow({ action: "start" }, result));
      await pin(`track-result-stop/${label}`, () =>
        follow({ action: "stop", session_id: SID_A }, result, true),
      );
    }
    await pin("track-cleanup/cleanup", async () => {
      await reset();
      await registerPwSessionOwner(SID_A, "alice");
      await trackPwSessionOwnership("pw_session", { action: "cleanup" }, "{}", "alice");
      return getPwSessionOwner(SID_A);
    });
  });
  it("extractPwScreenshotUrl and extractPwVisionCapture", async () => {
    const sid = "abcdef012345";
    const data = { screenshot: `shot_${sid}_4.png`, screenshot_step: 7 };
    for (const key of Object.keys(data))
      for (const [label, value] of forms(data[key as keyof typeof data]))
        await pin(`screenshotUrl-${key}/${label}`, () =>
          extractPwScreenshotUrl("pw_page", { session_id: sid }, show(withField(data, key, value)), 1000),
        );
    for (const [label, value] of [
      ["bigint", 5n],
      ["negative", -1],
      ["huge", 1e21],
    ] as const)
      await pin(`screenshotUrl-step-extra/${label}`, () =>
        extractPwScreenshotUrl(
          "pw_page",
          { session_id: sid },
          `{"screenshot_step": ${String(value).replace("n", "")}}`,
          1000,
        ),
      );
    for (const key of ["session_id", "sid"])
      for (const [label, value] of forms(sid)) {
        await pin(`screenshotUrl-args-${key}/${label}`, () =>
          extractPwScreenshotUrl("pw_page", withField({}, key, value), show(data), 1000),
        );
        await pin(`visionCapture-args-${key}/${label}`, () =>
          extractPwVisionCapture(
            "pw_page",
            withField({ action: "inspect" }, key, value),
            show({ vision_screenshot: `vision_${sid}_2.jpg` }),
          ),
        );
      }
    await pin("screenshotUrl-args-both/session_id-number-sid-valid", () =>
      extractPwScreenshotUrl("pw_page", { session_id: 5, sid }, show(data), 1000),
    );
    await pin("screenshotUrl-args-both/session_id-zero-sid-valid", () =>
      extractPwScreenshotUrl("pw_page", { session_id: 0, sid }, show(data), 1000),
    );
    await pin("screenshotUrl-args-both/session_id-empty-sid-valid", () =>
      extractPwScreenshotUrl("pw_page", { session_id: "", sid }, show(data), 1000),
    );
    for (const [label, value] of forms(`vision_${sid}_2.jpg`))
      await pin(`visionCapture-name/${label}`, () =>
        extractPwVisionCapture(
          "pw_page",
          { action: "inspect", session_id: sid },
          show(withField({}, "vision_screenshot", value)),
        ),
      );
    for (const [label, value] of forms({ session_id: sid }))
      await pin(`screenshotUrl-args/${label}`, () =>
        extractPwScreenshotUrl("pw_page", value === ABSENT ? undefined : value, show(data), 1000),
      );
    for (const [label, result] of [
      ["undefined", undefined],
      ["empty", ""],
      ["object", data],
      ["json-array", "[1]"],
      ["json-null", "null"],
      ["broken", "{x"],
      ["proto", '{"__proto__": {"screenshot_step": 3}}'],
    ] as const) {
      await pin(`screenshotUrl-result/${label}`, () =>
        extractPwScreenshotUrl("pw_page", { session_id: sid }, result, 1000),
      );
      await pin(`visionCapture-result/${label}`, () =>
        extractPwVisionCapture("pw_page", { action: "inspect", session_id: sid }, result),
      );
    }
  });
});

// ── 5. Chat messages and AX rows ──

describe("detectSessionUrl and AX rows", () => {
  let t: BaseDeTest;
  beforeEach(async () => {
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
  });
  afterEach(async () => {
    await t.fermer();
  });
  const SITE = "s.example";
  const URL_PAGE = `https://${SITE}/page`;
  const state = async (): Promise<unknown> => ({
    nodes: await t.base.all(
      "SELECT n.path, p.node_key AS parent, n.node_type, n.region_tag, n.role, n.name, n.node_key, n.verified_count, n.stale FROM ax_nodes n LEFT JOIN ax_nodes p ON p.id = n.parent_id ORDER BY n.id",
    ),
    selectors: await t.base.all(
      "SELECT strategy, value, success_count, failure_count FROM ax_selectors ORDER BY id",
    ),
  });
  const clear = async (): Promise<void> => {
    await t.base.run("DELETE FROM ax_selectors");
    await t.base.run("DELETE FROM ax_nodes");
  };
  const seed = async (stale = 1): Promise<number> => {
    const id = await t.base.insertId(
      "INSERT INTO ax_nodes (site, path, parent_id, node_type, region_tag, role, name, node_key, verified_count, last_ok, stale) VALUES (?, '/page', NULL, 'element', 'body', 'button', 'OK', 'button:ok', 5, 1, ?)",
      [SITE, stale],
    );
    await t.base.run(
      "INSERT INTO ax_selectors (node_id, strategy, value, success_count, failure_count) VALUES (?, 'css', 'a.b', 3, 0)",
      [id],
    );
    return id;
  };
  it("detectSessionUrl", async () => {
    const read = async (): Promise<string | null> => "http://current.example/";
    const sid = "abcdef012345";
    const msg = { role: "tool", content: `{"session_id": "${sid}"}` };
    for (const [label, value] of [
      ...forms(msg),
      ["content-array", { content: [`session_id ${sid}`] }],
      ["content-object", { content: { session_id: sid } }],
      ["proto", PROTO],
    ] as const)
      await pin(`detectSessionUrl-message/${label}`, () =>
        detectSessionUrl([value === ABSENT ? undefined : value], "alice", read),
      );
    for (const [label, value] of forms(msg.content))
      await pin(`detectSessionUrl-content/${label}`, () =>
        detectSessionUrl([withField(msg, "content", value)], "alice", read),
      );
    for (const [label, list] of [
      ["null", null],
      ["empty", []],
      ["non-dict-first", [msg, 5]],
      ["null-element", [null, msg]],
      ["older-first", [msg, { role: "user", content: "x" }]],
    ] as const)
      await pin(`detectSessionUrl-list/${label}`, () => detectSessionUrl(list, "alice", read));
  });
  it("recordAction reads the reply of the action and its ancestors", async () => {
    const result = { status: "ok", error: "", url: URL_PAGE };
    const record = async (a: Record<string, unknown>): Promise<unknown> => {
      const r = await recordAction(t.base, {
        url: URL_PAGE,
        role: "button",
        name: "Go",
        result,
        locatorKw: { css: "a.b" },
        ...a,
      } as never);
      const s = [r, await state()];
      await clear();
      return s;
    };
    for (const key of ["error", "url"])
      for (const [label, value] of forms(result[key as "error" | "url"]))
        await pin(`recordAction-result-${key}/${label}`, () =>
          record({ result: withField(result, key, value) }),
        );
    for (const [label, value] of forms(result))
      await pin(`recordAction-result/${label}`, () =>
        record({ result: value === ABSENT ? undefined : value }),
      );
    const anc = { role: "navigation", tag: "nav", name: "Menu" };
    for (const key of Object.keys(anc))
      for (const [label, value] of forms(anc[key as keyof typeof anc]))
        await pin(`recordAction-ancestor-${key}/${label}`, () =>
          record({ ancestors: [withField(anc, key, value)] }),
        );
    for (const [label, value] of forms([anc]))
      await pin(`recordAction-ancestors/${label}`, () =>
        record({ ancestors: value === ABSENT ? undefined : value }),
      );
  });
  it("recordInspection reads the nodes found on the page", async () => {
    const item = { role: "button", type: "button", name: "OK", text: "OK" };
    for (const key of Object.keys(item))
      for (const [label, value] of forms(item[key as keyof typeof item]))
        await pin(`recordInspection-item-${key}/${label}`, async () => {
          await seed();
          try {
            const presents = axExtractNodesFromInspect({ interactives: [withField(item, key, value)] });
            return [await recordInspection(t.base, URL_PAGE, presents), await state()];
          } finally {
            await clear();
          }
        });
  });
  it("rows: stale flags and counts", async () => {
    await seed(0);
    for (const stale of [0, 1, 2, null])
      await pin(`rows-stale/${String(stale)}`, async () => {
        await t.base
          .run("UPDATE ax_nodes SET stale = ?", [stale])
          .catch((e: unknown) => (e as Error).message);
        const tree = await loadDomTree(t.base, SITE, { includeStale: true });
        return [
          [...tree.values()].map((p) => [...p.byId.values()].map((n) => n.stale)),
          await searchNodes(t.base, SITE, "ok"),
        ];
      });
    await t.base.run("UPDATE ax_nodes SET stale = 0");
    await pin("rows-signal/one-node", () => siteSignal(t.base, SITE));
    await pin("rows-signal/failing-read", () =>
      siteSignal({ ...t.base, get: () => Promise.reject(new Error("db down")) } as never, SITE),
    );
    const id = await t.base.get<{ id: number }>("SELECT id FROM ax_nodes");
    for (const stale of [0, 1, 2])
      await pin(`rows-findPath-action_stale/${stale}`, async () => {
        await t.base.run("UPDATE ax_nodes SET stale = ?", [stale]);
        await t.base.run("DELETE FROM ax_transitions");
        await t.base.run(
          "INSERT INTO ax_transitions (site, from_path, action_node_id, to_path, verified_count, last_ok) VALUES (?, '/a', ?, '/b', 2, 1)",
          [SITE, id?.["id"] ?? 0],
        );
        const r = (await findPath(t.base, SITE, "/b", "/a")) as { found?: unknown; steps?: unknown[] };
        return { found: r.found, steps: r.steps?.length };
      });
  });
});

// ── 6. Network policy (security): verdicts per destination, profile mode and allowlist ──

describe("browser destination verdicts", () => {
  const host: HoteNavigateur = {
    adresses: ["192.168.50.5", "2001:db8::5"]
      .map((a) => adresseIpOuNul(a))
      .filter((a): a is AdresseIp => a !== null),
    reseaux: [{ version: 4, adresse: 0xac110000n, masque: 0xffff0000n }],
  };
  const TABLE: Record<string, string[]> = {
    "example.org": ["93.184.216.34"],
    "lan.example": ["10.0.0.7"],
    "intranet.lan": ["10.0.0.8"],
    "piege.example": ["93.184.216.34", "127.0.0.1"],
    "meta.example": ["169.254.169.254"],
    "prive.example": ["10.1.2.3"],
    "double.example": ["93.184.216.34", "2001:db8::50"],
  };
  const resolveHost = async (name: string): Promise<string[]> => {
    const a = TABLE[name];
    if (a === undefined) throw new Error(`getaddrinfo ENOTFOUND ${name}`);
    return a;
  };
  const verdict = async (
    profile: Record<string, unknown>,
    name: string,
    port = 443,
    allowlist: unknown = [],
  ): Promise<unknown> => {
    const v = await jugeRelaisBac(
      () => ({ id: "web", mode: "bridge", ips: [], domains: [], ports: [], ...profile }) as never,
      {
        allowlist: parseConfigFile({ browser: { url_allowlist: allowlist } }).file.browser.url_allowlist,
        hote: host,
        resoudre: resolveHost,
      },
    )(name, port);
    return v.ok ? { ok: true, adresses: v.adresses } : { ok: false, motif: v.motif };
  };
  const HOSTS = [
    "127.0.0.1",
    "::1",
    "169.254.169.254",
    "0.0.0.0",
    "192.168.50.5",
    "172.17.0.3",
    "piege.example",
    "meta.example",
    "lan.example",
    "prive.example",
    "example.org",
    "double.example",
    "introuvable.example",
  ];
  it("every destination under every mode and every plain allowlist", async () => {
    const modes: [string, unknown][] = [
      ["bridge", "bridge"],
      ["none", "none"],
      ["allowlist_ip", "allowlist_ip"],
      ["upper", "BRIDGE"],
      ["number", 5],
      ["null", null],
      ["undefined", undefined],
      ["array", ["bridge"]],
    ];
    for (const [label, mode] of modes)
      for (const h of HOSTS)
        await pin(`mode-${h}/${label}`, () =>
          verdict({ mode, ips: ["93.184.216.0/24"], domains: ["lan.example"], ports: [443] }, h),
        );
    const lists: [string, unknown][] = [
      ["array", ["intranet.lan"]],
      ["text-comma", "intranet.lan, 10.0.0.0/8"],
      ["star", "*.lan"],
      ["dot", ".example"],
      ["empty-text", ""],
      ["empty-array", []],
      ["network", ["10.0.0.0/24"]],
      ["case", ["LAN.EXAMPLE ", " Intranet.LAN"]],
    ];
    for (const [label, list] of lists)
      for (const h of HOSTS) await pin(`allowlist-${h}/${label}`, () => verdict({}, h, 443, list));
  });
  it("profile protections and ports", async () => {
    const base = {
      mode: "allowlist_ip",
      ips: ["93.184.216.0/24"],
      domains: ["lan.example"],
      ports: [443],
      block_metadata: true,
      block_lan: true,
      block_host: true,
    };
    for (const key of ["block_metadata", "block_lan", "block_host"])
      for (const [label, value] of [
        ["true", true],
        ["false", false],
        ["absent", ABSENT],
      ] as const)
        for (const h of ["example.org", "lan.example", "prive.example", "meta.example", "127.0.0.1"])
          await pin(`protection-${key}-${h}/${label}`, () =>
            verdict({ ...base, mode: "bridge", ...withField({}, key, value) }, h),
          );
    for (const port of [443, 80, 0, 65535])
      await pin(`port/${port}`, () => verdict(base, "example.org", port));
    for (const [label, ips] of [
      ["strings", ["93.184.216.0/24"]],
      ["mixed", [5, null, "93.184.216.0/24", ["x"], "bad"]],
      ["none", []],
    ] as const)
      for (const h of ["example.org", "lan.example", "prive.example"])
        await pin(`ips-${h}/${label}`, () => verdict({ ...base, ips, domains: [] }, h));
  });
});

// EXPECTED: recorded from the code before the schemas (PROBE_OUT=<file>), never edited by hand: per group, the usual outcome, then the outcomes of the labels that differ.
// BEGIN EXPECTED
// prettier-ignore
const EXPECTED: Record<string, [string, Record<string, string[]>]> = {
  "req500/error": ["{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["absent"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":null,\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["null"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"abc [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":7,\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["number"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":0,\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["zero"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":1.5,\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["float"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":true,\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["true"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":false,\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["false"],
    "{\"ok\":false,\"error\":\"browser_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["empty"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":[\\\"x\\\"],\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["array"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":{\\\"a\\\":1},\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["object"],
  }],
  "req500/code": ["{\"ok\":false,\"error\":\"boom\",\"message\":\"boom [on tab 2]\",\"active_tab\":1,\"total_tabs\":2}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["normal"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":null,\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["null"],
    "{\"ok\":false,\"error\":\"abc\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":7,\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["number"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":0,\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["zero"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":1.5,\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["float"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":true,\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["true"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":false,\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["false"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":[\\\"x\\\"],\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["array"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":{\\\"a\\\":1},\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["object"],
  }],
  "req500/fix": ["{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["normal"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":null,\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["null"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"abc\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":7,\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["number"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":0,\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["zero"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":1.5,\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["float"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":true,\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["true"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":false,\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["false"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":[\\\"x\\\"],\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["array"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":{\\\"a\\\":1},\\\"tab_hint\\\":\\\"on tab 2\\\",\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["object"],
  }],
  "req500/tab_hint": ["{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["normal"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":null,\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["null"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [abc]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":7,\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["number"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":0,\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["zero"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":1.5,\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["float"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":true,\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["true"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":false,\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["false"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":[\\\"x\\\"],\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["array"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"error\\\":\\\"boom\\\",\\\"code\\\":\\\"my_code\\\",\\\"fix\\\":\\\"do x\\\",\\\"tab_hint\\\":{\\\"a\\\":1},\\\"active_tab\\\":1,\\\"total_tabs\\\":2,\\\"suggestions\\\":[\\\"a\\\"]}\"}": ["object"],
  }],
  "req500/active_tab": ["{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"total_tabs\":2,\"suggestions\":[\"a\"],\"active_tab\":null}": ["absent"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":null,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["null"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":\"abc\",\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":7,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["number"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":0,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["zero"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1.5,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["float"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":true,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["true"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":false,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["false"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":\"\",\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["empty"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":[\"x\"],\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["array"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":{\"a\":1},\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["object"],
  }],
  "req500/total_tabs": ["{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"suggestions\":[\"a\"],\"total_tabs\":null}": ["absent"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":null,\"suggestions\":[\"a\"]}": ["null"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":\"abc\",\"suggestions\":[\"a\"]}": ["string"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":7,\"suggestions\":[\"a\"]}": ["number"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":0,\"suggestions\":[\"a\"]}": ["zero"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":1.5,\"suggestions\":[\"a\"]}": ["float"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":true,\"suggestions\":[\"a\"]}": ["true"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":false,\"suggestions\":[\"a\"]}": ["false"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":\"\",\"suggestions\":[\"a\"]}": ["empty"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":[\"x\"],\"suggestions\":[\"a\"]}": ["array"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":{\"a\":1},\"suggestions\":[\"a\"]}": ["object"],
  }],
  "req500/suggestions": ["{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2}": ["absent"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":null}": ["null"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":\"abc\"}": ["string"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":7}": ["number"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":0}": ["zero"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":1.5}": ["float"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":true}": ["true"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":false}": ["false"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":\"\"}": ["empty"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"x\"]}": ["array"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":{\"a\":1}}": ["object"],
  }],
  "req404/error": ["{\"ok\":false,\"error\":\"session_not_found\",\"message\":\"Session not found\",\"fix\":\"start one with pw_session(action='start')\"}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["normal"],
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"abc [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
  }],
  "req404/code": ["{\"ok\":false,\"error\":\"session_not_found\",\"message\":\"Session not found\",\"fix\":\"start one with pw_session(action='start')\"}", {
    "{\"ok\":false,\"error\":\"my_code\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["normal"],
    "{\"ok\":false,\"error\":\"abc\",\"message\":\"boom [on tab 2]\",\"fix\":\"do x\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
  }],
  "req410/error": ["{\"ok\":false,\"error\":\"session_expired\",\"message\":\"Session expired\",\"fix\":\"reopen with pw_session(action='start')\"}", {}],
  "req410/code": ["{\"ok\":false,\"error\":\"session_expired\",\"message\":\"Session expired\",\"fix\":\"reopen with pw_session(action='start')\"}", {}],
  "req200/error": ["{\"error\":\"boom\",\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["absent"],
    "{\"error\":null,\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["null"],
    "{\"error\":\"abc\",\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"error\":7,\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["number"],
    "{\"error\":0,\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["zero"],
    "{\"error\":1.5,\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["float"],
    "{\"error\":true,\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["true"],
    "{\"error\":false,\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["false"],
    "{\"error\":\"\",\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["empty"],
    "{\"error\":[\"x\"],\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["array"],
    "{\"error\":{\"a\":1},\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["object"],
  }],
  "req200/code": ["{\"error\":\"boom\",\"code\":\"my_code\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}", {
    "{\"error\":\"boom\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["absent"],
    "{\"error\":\"boom\",\"code\":null,\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["null"],
    "{\"error\":\"boom\",\"code\":\"abc\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["string"],
    "{\"error\":\"boom\",\"code\":7,\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["number"],
    "{\"error\":\"boom\",\"code\":0,\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["zero"],
    "{\"error\":\"boom\",\"code\":1.5,\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["float"],
    "{\"error\":\"boom\",\"code\":true,\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["true"],
    "{\"error\":\"boom\",\"code\":false,\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["false"],
    "{\"error\":\"boom\",\"code\":\"\",\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["empty"],
    "{\"error\":\"boom\",\"code\":[\"x\"],\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["array"],
    "{\"error\":\"boom\",\"code\":{\"a\":1},\"fix\":\"do x\",\"tab_hint\":\"on tab 2\",\"active_tab\":1,\"total_tabs\":2,\"suggestions\":[\"a\"]}": ["object"],
  }],
  "reqbody500": ["{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"[1,2]\"}", {
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"\\\"boom\\\"\"}": ["string"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"7\"}": ["number"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"null\"}": ["null"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\"}": ["empty"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{broken\"}": ["broken"],
    "{\"ok\":false,\"error\":\"c1\",\"message\":\"boom\"}": ["proto-own"],
    "{\"ok\":false,\"error\":\"service_error\",\"message\":\"Playwright error (500)\",\"fix\":\"{\\\"__proto__\\\": {\\\"error\\\": \\\"inherited\\\", \\\"code\\\": \\\"c2\\\"}}\"}": ["proto-only"],
    "{\"ok\":false,\"error\":\"c3\",\"message\":\"boom\",\"constructor\":5}": ["constructor"],
    "{\"ok\":false,\"error\":\"c4\",\"message\":\"boom\",\"extra\":{\"k\":1.0}}": ["context"],
  }],
  "reqbody200": ["[1,2]", {
    "\"boom\"": ["string"],
    "7": ["number"],
    "null": ["null"],
    "{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"Expecting value: line 1 column 1 (char 0)\"}": ["empty"],
    "{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"Expecting property name enclosed in double quotes: line 1 column 2 (char 1)\"}": ["broken"],
    "{\"__proto__\":{\"error\":\"inherited\"},\"error\":\"boom\",\"code\":\"c1\"}": ["proto-own"],
    "{\"__proto__\":{\"error\":\"inherited\",\"code\":\"c2\"}}": ["proto-only"],
    "{\"constructor\":5,\"error\":\"boom\",\"code\":\"c3\"}": ["constructor"],
    "{\"error\":\"boom\",\"code\":\"c4\",\"ok\":true,\"status\":\"x\",\"owner\":\"o\",\"message\":\"m\",\"extra\":{\"k\":1.0}}": ["context"],
  }],
  "reqbody404": ["{\"ok\":false,\"error\":\"session_not_found\",\"message\":\"Session not found\",\"fix\":\"start one with pw_session(action='start')\"}", {
    "{\"ok\":false,\"error\":\"c1\",\"message\":\"boom\"}": ["proto-own"],
    "{\"ok\":false,\"error\":\"c3\",\"message\":\"boom\",\"constructor\":5}": ["constructor"],
    "{\"ok\":false,\"error\":\"c4\",\"message\":\"boom\",\"extra\":{\"k\":1.0}}": ["context"],
  }],
  "finishAct-snapshot-error": ["{\"ok\":true}", {
    "{\"ok\":true,\"page_after\":{\"page\":1}}": ["absent"],
    "{\"ok\":true,\"page_after\":{\"page\":1,\"error\":\"\"}}": ["empty"],
  }],
  "finishAct-result-error": ["{\"ok\":true,\"error\":\"boom\"}", {
    "{\"ok\":true,\"page_after\":{\"page\":1}}": ["absent"],
    "{\"ok\":true,\"error\":null}": ["null"],
    "{\"ok\":true,\"error\":\"abc\"}": ["string"],
    "{\"ok\":true,\"error\":7}": ["number"],
    "{\"ok\":true,\"error\":0}": ["zero"],
    "{\"ok\":true,\"error\":1.5}": ["float"],
    "{\"ok\":true,\"error\":true}": ["true"],
    "{\"ok\":true,\"error\":false}": ["false"],
    "{\"ok\":true,\"error\":\"\",\"page_after\":{\"page\":1}}": ["empty"],
    "{\"ok\":true,\"error\":[\"x\"]}": ["array"],
    "{\"ok\":true,\"error\":{\"a\":1}}": ["object"],
  }],
  "finishAct-snapshot-body": ["{\"ok\":true}", {}],
  "finishAct-result-type": ["[1]", {
    "\"x\"": ["string"],
    "null": ["null"],
    "5": ["number"],
  }],
  "axGetCurrentUrl": ["\"\"", {
    "\"http://a.example/\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "urlCouranteDeSession-url": ["null", {
    "\"http://a.example/\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "urlCouranteDeSession-current_url": ["null", {}],
  "urlCouranteDeSession-body": ["null", {
    "throws ErreurJsonPy: Expecting property name enclosed in double quotes: line 1 column 2 (char 1)": ["broken"],
    "throws ErreurJsonPy: Expecting value: line 1 column 1 (char 0)": ["empty"],
  }],
  "axGetCurrentUrl-body": ["\"\"", {}],
  "screenshotResult/screenshot": ["{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"The browser service sent a screenshot reply that could not be read.\"}", {
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["normal"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":null,\"screenshot_url\":null,\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["absent","null"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"abc\",\"screenshot_url\":\"/api/playwright/screenshot/abc\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["string"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"\",\"screenshot_url\":null,\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["empty"],
  }],
  "screenshotResult/screenshot_step": ["{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"The browser service sent a screenshot reply that could not be read.\"}", {
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["normal"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"elements\":[{\"a\":1}]}": ["absent"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":7,\"elements\":[{\"a\":1}]}": ["number"],
  }],
  "screenshotResult/elements": ["{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"The browser service sent a screenshot reply that could not be read.\"}", {
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["normal"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3}": ["absent"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[\"x\"]}": ["array"],
  }],
  "screenshotResult/error": ["{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"The browser service sent a screenshot reply that could not be read.\"}", {
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"shot_abc_1.png\",\"screenshot_url\":\"/api/playwright/screenshot/shot_abc_1.png\",\"full_page\":false,\"target\":\"t\",\"screenshot_step\":3,\"elements\":[{\"a\":1}]}": ["normal","absent","empty"],
    "{\"screenshot\":\"shot_abc_1.png\",\"screenshot_step\":3,\"elements\":[{\"a\":1}],\"error\":\"abc\"}": ["string"],
  }],
  "screenshotResult-whole": ["{\"ok\":false,\"error\":\"invalid_response\",\"message\":\"The browser service sent a screenshot reply that could not be read.\"}", {
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":\"x.png\",\"screenshot_url\":\"/api/playwright/screenshot/x.png\",\"full_page\":false}": ["normal"],
    "{\"ok\":true,\"action\":\"screenshot\",\"screenshot\":null,\"screenshot_url\":null,\"full_page\":false}": ["object","proto"],
  }],
  "axExtract-item-role": ["{\"nodes\":[],\"complete\":false}", {
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":true}": ["normal","empty"],
    "{\"nodes\":[{\"role\":\"abc\",\"name\":\"Go\"}],\"complete\":true}": ["string"],
  }],
  "axExtract-item-type": ["{\"nodes\":[],\"complete\":false}", {
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":true}": ["normal","string","empty"],
  }],
  "axExtract-item-name": ["{\"nodes\":[],\"complete\":false}", {
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":true}": ["normal","empty"],
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"abc\"}],\"complete\":true}": ["string"],
  }],
  "axExtract-item-text": ["{\"nodes\":[],\"complete\":false}", {
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":true}": ["normal","string","empty"],
  }],
  "axExtract-interactives": ["null", {
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":true}": ["normal"],
    "{\"nodes\":[],\"complete\":false}": ["array"],
  }],
  "axExtract-whole": ["null", {
    "{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":true}": ["normal"],
  }],
  "axExtract-items": ["{\"nodes\":[{\"role\":\"button\",\"name\":\"Go\"}],\"complete\":false}", {}],
  "pwVerbOf-pw_session-action": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-pw_session-do": ["\"\"", {}],
  "pwVerbOf-pw_session-op": ["\"\"", {}],
  "pwVerbOf-pw_act-action": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-pw_act-do": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-pw_act-op": ["\"\"", {}],
  "pwVerbOf-pw_page-action": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-pw_page-do": ["\"\"", {}],
  "pwVerbOf-pw_page-op": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-unknown_tool-action": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-unknown_tool-do": ["\"\"", {}],
  "pwVerbOf-unknown_tool-op": ["\"\"", {}],
  "pwVerbOf-constructor-action": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-constructor-do": ["\"\"", {}],
  "pwVerbOf-constructor-op": ["\"\"", {}],
  "pwVerbOf-__proto__-action": ["\"\"", {
    "\"go\"": ["normal"],
    "\"abc\"": ["string"],
  }],
  "pwVerbOf-__proto__-do": ["\"\"", {}],
  "pwVerbOf-__proto__-op": ["\"\"", {}],
  "pwVerbOf-args": ["\"\"", {
    "\"go\"": ["normal","blank-first"],
  }],
  "pwOwnerPath": ["null", {
    "\"abcdefgh1.owner\"": ["normal"],
  }],
  "getPwSessionOwner": ["null", {}],
  "refusSessionDAutrui": ["{\"ok\":false,\"error\":\"not_your_session\",\"message\":\"unknown browser session for this account\",\"fix\":\"pw_session(action='start', url=…) opens (or finds) your own\"}", {
    "null": ["absent","null","empty"],
  }],
  "refusSessionDAutrui-registered-text-id": ["{\"ok\":false,\"error\":\"not_your_session\",\"message\":\"unknown browser session for this account\",\"fix\":\"pw_session(action='start', url=…) opens (or finds) your own\"}", {}],
  "track-start-session_id": ["[null,null]", {
    "[null,\"alice\"]": ["normal"],
  }],
  "track-start-sid": ["[null,null]", {}],
  "track-stop-ok": ["[\"alice\",null]", {
    "[null,null]": ["normal","absent","true"],
  }],
  "track-stop-error": ["[\"alice\",null]", {
    "[null,null]": ["normal","absent","empty"],
  }],
  "track-stop-args-session_id": ["[\"alice\",null]", {
    "[null,null]": ["normal"],
  }],
  "track-args": ["[null,null]", {
    "[null,\"alice\"]": ["normal"],
  }],
  "track-result-start": ["[null,null]", {}],
  "track-result-stop": ["[\"alice\",null]", {
    "[null,null]": ["undefined","null","empty","proto"],
  }],
  "track-cleanup": ["\"alice\"", {}],
  "screenshotUrl-screenshot": ["null", {
    "{\"url\":\"/api/playwright/screenshot/shot_abcdef012345_4.png?t=1000000\",\"step\":4,\"session_id\":\"abcdef012345\"}": ["normal"],
    "{\"url\":\"/api/playwright/screenshot/step_abcdef012345_7.jpg?t=1000000\",\"step\":7,\"session_id\":\"abcdef012345\"}": ["absent","null","string","empty","object"],
  }],
  "screenshotUrl-screenshot_step": ["null", {
    "{\"url\":\"/api/playwright/screenshot/shot_abcdef012345_4.png?t=1000000\",\"step\":4,\"session_id\":\"abcdef012345\"}": ["normal","absent","number"],
  }],
  "screenshotUrl-step-extra": ["null", {
    "{\"url\":\"/api/playwright/screenshot/step_abcdef012345_5.jpg?t=1000000\",\"step\":5,\"session_id\":\"abcdef012345\"}": ["bigint"],
  }],
  "screenshotUrl-args-session_id": ["null", {
    "{\"url\":\"/api/playwright/screenshot/shot_abcdef012345_4.png?t=1000000\",\"step\":4,\"session_id\":\"abcdef012345\"}": ["normal"],
  }],
  "visionCapture-args-session_id": ["null", {
    "\"vision_abcdef012345_2.jpg\"": ["normal"],
  }],
  "screenshotUrl-args-sid": ["null", {}],
  "visionCapture-args-sid": ["null", {}],
  "screenshotUrl-args-both": ["null", {}],
  "visionCapture-name": ["null", {
    "\"vision_abcdef012345_2.jpg\"": ["normal"],
  }],
  "screenshotUrl-args": ["null", {
    "{\"url\":\"/api/playwright/screenshot/shot_abcdef012345_4.png?t=1000000\",\"step\":4,\"session_id\":\"abcdef012345\"}": ["normal"],
  }],
  "screenshotUrl-result": ["null", {}],
  "visionCapture-result": ["null", {}],
  "detectSessionUrl-message": ["null", {
    "\"http://current.example/\"": ["normal"],
  }],
  "detectSessionUrl-content": ["null", {
    "\"http://current.example/\"": ["normal"],
  }],
  "detectSessionUrl-list": ["null", {
    "\"http://current.example/\"": ["null-element","older-first"],
  }],
  "recordAction-result-error": ["[null,{\"nodes\":[],\"selectors\":[]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal","absent","empty"],
  }],
  "recordAction-result-url": ["[null,{\"nodes\":[],\"selectors\":[]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal","absent","string","empty"],
  }],
  "recordAction-result": ["[null,{\"nodes\":[],\"selectors\":[]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal","object"],
  }],
  "recordAction-ancestor-role": ["[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"navigation\",\"role\":\"navigation\",\"name\":\"Menu\",\"node_key\":\"navigation:menu\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"navigation:menu\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal"],
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"abc\",\"role\":\"abc\",\"name\":\"Menu\",\"node_key\":\"abc:menu\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"abc:menu\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["string"],
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"nav\",\"role\":\"nav\",\"name\":\"Menu\",\"node_key\":\"nav:menu\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"nav:menu\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["empty"],
  }],
  "recordAction-ancestor-tag": ["[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"navigation\",\"role\":\"navigation\",\"name\":\"Menu\",\"node_key\":\"navigation:menu\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"navigation:menu\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal","string","empty"],
  }],
  "recordAction-ancestor-name": ["[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"navigation\",\"role\":\"navigation\",\"name\":\"Menu\",\"node_key\":\"navigation:menu\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"navigation:menu\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal"],
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"navigation\",\"role\":\"navigation\",\"name\":\"abc\",\"node_key\":\"navigation:abc\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"navigation:abc\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["string"],
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"navigation\",\"role\":\"navigation\",\"name\":\"\",\"node_key\":\"region:navigation\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:navigation\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["empty"],
  }],
  "recordAction-ancestors": ["[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"body\",\"role\":\"region\",\"name\":\"body\",\"node_key\":\"region:body\",\"verified_count\":0,\"stale\":0},{\"path\":\"/page\",\"parent\":\"region:body\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]", {
    "[\"saved\",{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"region\",\"region_tag\":\"navigation\",\"role\":\"navigation\",\"name\":\"Menu\",\"node_key\":\"navigation:menu\",\"verified_count\":1,\"stale\":0},{\"path\":\"/page\",\"parent\":\"navigation:menu\",\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"Go\",\"node_key\":\"button:go\",\"verified_count\":1,\"stale\":0}],\"selectors\":[{\"strategy\":\"role_name\",\"value\":\"button|Go\",\"success_count\":1,\"failure_count\":0},{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":1,\"failure_count\":0}]}]": ["normal"],
  }],
  "recordInspection-item-role": ["[{\"revived\":0,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":1}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]", {
    "[{\"revived\":1,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":0}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]": ["normal","empty"],
    "[{\"revived\":0,\"deleted\":1},{\"nodes\":[],\"selectors\":[]}]": ["string"],
  }],
  "recordInspection-item-type": ["[{\"revived\":0,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":1}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]", {
    "[{\"revived\":1,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":0}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]": ["normal","string","empty"],
  }],
  "recordInspection-item-name": ["[{\"revived\":0,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":1}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]", {
    "[{\"revived\":1,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":0}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]": ["normal","empty"],
    "[{\"revived\":0,\"deleted\":1},{\"nodes\":[],\"selectors\":[]}]": ["string"],
  }],
  "recordInspection-item-text": ["[{\"revived\":0,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":1}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]", {
    "[{\"revived\":1,\"deleted\":0},{\"nodes\":[{\"path\":\"/page\",\"parent\":null,\"node_type\":\"element\",\"region_tag\":\"body\",\"role\":\"button\",\"name\":\"OK\",\"node_key\":\"button:ok\",\"verified_count\":5,\"stale\":0}],\"selectors\":[{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}]}]": ["normal","string","empty"],
  }],
  "rows-stale": ["[[],[]]", {
    "[[[false]],[{\"path\":\"/page\",\"role\":\"button\",\"name\":\"OK\",\"region_tag\":\"body\",\"verified_count\":5,\"stale\":false,\"selector\":{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}}]]": ["0"],
    "[[[true]],[{\"path\":\"/page\",\"role\":\"button\",\"name\":\"OK\",\"region_tag\":\"body\",\"verified_count\":5,\"stale\":true,\"selector\":{\"strategy\":\"css\",\"value\":\"a.b\",\"success_count\":3,\"failure_count\":0}}]]": ["1"],
  }],
  "rows-signal": ["1", {
    "3": ["failing-read"],
  }],
  "rows-findPath-action_stale": ["{\"found\":false,\"steps\":0}", {
    "{\"found\":true,\"steps\":1}": ["0"],
  }],
  "mode-127.0.0.1": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-::1": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address reserved to the host or its local network (::1)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-169.254.169.254": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-0.0.0.0": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address reserved to the host or its local network (0.0.0.0)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-192.168.50.5": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address of the machine hosting Elpis (192.168.50.5)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-172.17.0.3": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"internal network of the machine hosting Elpis (172.17.0.3)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-piege.example": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-meta.example": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}": ["bridge","allowlist_ip"],
  }],
  "mode-lan.example": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":true,\"adresses\":[\"10.0.0.7\"]}": ["bridge","allowlist_ip"],
  }],
  "mode-prive.example": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":true,\"adresses\":[\"10.1.2.3\"]}": ["bridge"],
    "{\"ok\":false,\"motif\":\"prive.example is not in the sandbox's allowed destinations\"}": ["allowlist_ip"],
  }],
  "mode-example.org": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}": ["bridge","allowlist_ip"],
  }],
  "mode-double.example": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":true,\"adresses\":[\"93.184.216.34\",\"2001:db8::50\"]}": ["bridge"],
    "{\"ok\":false,\"motif\":\"double.example is not in the sandbox's allowed destinations\"}": ["allowlist_ip"],
  }],
  "mode-introuvable.example": ["{\"ok\":false,\"motif\":\"the sandbox network is none: only sites served inside the sandbox (localhost) are reachable\"}", {
    "{\"ok\":false,\"motif\":\"name not found (introuvable.example)\"}": ["bridge","allowlist_ip"],
  }],
  "allowlist-127.0.0.1": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}", {}],
  "allowlist-::1": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (::1)\"}", {}],
  "allowlist-169.254.169.254": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}", {}],
  "allowlist-0.0.0.0": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (0.0.0.0)\"}", {}],
  "allowlist-192.168.50.5": ["{\"ok\":false,\"motif\":\"address of the machine hosting Elpis (192.168.50.5)\"}", {}],
  "allowlist-172.17.0.3": ["{\"ok\":false,\"motif\":\"internal network of the machine hosting Elpis (172.17.0.3)\"}", {}],
  "allowlist-piege.example": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}", {}],
  "allowlist-meta.example": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}", {}],
  "allowlist-lan.example": ["{\"ok\":true,\"adresses\":[\"10.0.0.7\"]}", {
    "{\"ok\":false,\"motif\":\"local network host not in the allowlist (lan.example)\"}": ["array","star"],
  }],
  "allowlist-prive.example": ["{\"ok\":false,\"motif\":\"local network host not in the allowlist (prive.example)\"}", {
    "{\"ok\":true,\"adresses\":[\"10.1.2.3\"]}": ["text-comma","dot","empty-text","empty-array"],
  }],
  "allowlist-example.org": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}", {}],
  "allowlist-double.example": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\",\"2001:db8::50\"]}", {}],
  "allowlist-introuvable.example": ["{\"ok\":false,\"motif\":\"name not found (introuvable.example)\"}", {}],
  "protection-block_metadata-example.org": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}", {}],
  "protection-block_metadata-lan.example": ["{\"ok\":false,\"motif\":\"lan.example is on the local network, refused by the sandbox network\"}", {}],
  "protection-block_metadata-prive.example": ["{\"ok\":false,\"motif\":\"prive.example is on the local network, refused by the sandbox network\"}", {}],
  "protection-block_metadata-meta.example": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}", {}],
  "protection-block_metadata-127.0.0.1": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}", {}],
  "protection-block_lan-example.org": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}", {}],
  "protection-block_lan-lan.example": ["{\"ok\":false,\"motif\":\"lan.example is on the local network, refused by the sandbox network\"}", {
    "{\"ok\":true,\"adresses\":[\"10.0.0.7\"]}": ["false"],
  }],
  "protection-block_lan-prive.example": ["{\"ok\":false,\"motif\":\"prive.example is on the local network, refused by the sandbox network\"}", {
    "{\"ok\":true,\"adresses\":[\"10.1.2.3\"]}": ["false"],
  }],
  "protection-block_lan-meta.example": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}", {}],
  "protection-block_lan-127.0.0.1": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}", {}],
  "protection-block_host-example.org": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}", {}],
  "protection-block_host-lan.example": ["{\"ok\":false,\"motif\":\"lan.example is on the local network, refused by the sandbox network\"}", {}],
  "protection-block_host-prive.example": ["{\"ok\":false,\"motif\":\"prive.example is on the local network, refused by the sandbox network\"}", {}],
  "protection-block_host-meta.example": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (169.254.169.254)\"}", {}],
  "protection-block_host-127.0.0.1": ["{\"ok\":false,\"motif\":\"address reserved to the host or its local network (127.0.0.1)\"}", {}],
  "port": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}", {
    "{\"ok\":false,\"motif\":\"port 80 is not one of the sandbox's allowed ports\"}": ["80"],
    "{\"ok\":false,\"motif\":\"port 0 is not one of the sandbox's allowed ports\"}": ["0"],
    "{\"ok\":false,\"motif\":\"port 65535 is not one of the sandbox's allowed ports\"}": ["65535"],
  }],
  "ips-example.org": ["{\"ok\":true,\"adresses\":[\"93.184.216.34\"]}", {
    "{\"ok\":false,\"motif\":\"example.org is not in the sandbox's allowed destinations\"}": ["none"],
  }],
  "ips-lan.example": ["{\"ok\":false,\"motif\":\"lan.example is not in the sandbox's allowed destinations\"}", {}],
  "ips-prive.example": ["{\"ok\":false,\"motif\":\"prive.example is not in the sandbox's allowed destinations\"}", {}],
};
// END EXPECTED

afterAll(() => {
  if (PROBE !== undefined) writeFileSync(PROBE, JSON.stringify(recorded, null, 1));
  else
    for (const [group, e] of Object.entries(EXPECTED))
      for (const l of Object.values(e[1]).flat())
        expect(seen.has(`${group}/${l}`), `${group}/${l} was not run`).toBe(true);
});
