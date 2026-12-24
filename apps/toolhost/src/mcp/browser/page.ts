// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/page.ts — `pw_page` (inspection recorded by the AX memory, images, text, tabs…), `pw_dialog`, `pw_wait` (pause, or condition polled by slices with a heartbeat) and `pw_expect`. */
import { setTimeout as sleep } from "node:timers/promises";

import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  axExtractNodesFromInspect,
  buildLocatorPayload,
  clampItems,
  dslToSelector,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parsePageState,
  parseServiceError,
  recordInspection,
  screenshotResult,
} from "@elpis/browser";
import type { BrowserClient } from "@elpis/browser";
import { Heartbeat } from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";

import { clamp, envInteger, openCall, callUrlRefusal } from "./call";
import type { ServicesBrowser } from "./call";
import { byNonNull } from "./elements";
import { bestEffortQuiet } from "../../best-effort";
import type {
  pwDialogArgumentsSchema,
  pwExpectArgumentsSchema,
  pwPageArgumentsSchema,
  pwWaitArgumentsSchema,
} from "./browser-arguments-schema";
import type { z } from "zod";

type PageArgs = z.output<typeof pwPageArgumentsSchema>;
type DialogArgs = z.output<typeof pwDialogArgumentsSchema>;
type WaitArgs = z.output<typeof pwWaitArgumentsSchema>;
type ExpectArgs = z.output<typeof pwExpectArgumentsSchema>;

const CONDITIONS = [
  "hidden",
  "visible",
  "attached",
  "detached",
  "text_contains",
  "text_changes",
  "count_increases",
  "count_decreases",
  "attribute_changes",
];

/** Raw `selector` trimmed, else the selector of the DSL target. */
function selector(a: { readonly selector: string; readonly target: string }): string {
  return a.selector.trim() || dslToSelector(a.target);
}

/** `pw_page`: operations on the page (`action`/`op`); the inspection feeds the AX memory (stale elements seen again or removed). */
export function pwPage(s: ServicesBrowser) {
  return async (a: PageArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client, ax } = o.appel;
    const op = first(a.action, a.op);
    const v = mergeValue(a.value, a.v);
    const sid = a.session_id;
    if (!op)
      return errPw("action_required", "", {
        message: "pw_page needs to know WHICH page operation to run.",
        fix: "pw_page(session_id, action='inspect'|'text'|'screenshot'|'extract'|…). action= (legacy synonym: op=) is required.",
      });
    if (op === "inspect") {
      const level = a.level;
      const params: Dict = {
        session_id: sid,
        level: ["lite", "nav", "full"].includes(level) ? level : "lite",
        viewport_only: a.viewport_only ? "true" : "false",
        max_items: clamp(a.max_items, 1, 200),
      };
      if (a.since_step > 0) params["since_step"] = a.since_step;
      if (a.include_frames) params["include_frames"] = "true";
      if (!a.pierce_shadow) params["pierce_shadow"] = "false";
      // skip_screenshot=true asked for by the model: no image at all, the vision one included.
      const r = await client.req("GET", "/smart_inspect", {
        params,
        vision: !a.skip_screenshot,
      });
      const url = ax !== null && estDict(r) ? parsePageState(r)?.fields.url : undefined;
      if (ax !== null && url)
        await bestEffortQuiet("browser: recording the inspection", () =>
          recordInspection(ax, url, axExtractNodesFromInspect(r)),
        );
      return r;
    }
    if (op === "screenshot") {
      const target = mergeTarget(a.target, a.selector);
      let r: unknown;
      if (target) {
        const [payload] = buildLocatorPayload({ target });
        payload["session_id"] = sid;
        r = await client.req("POST", "/element_screenshot", { json: payload });
      } else
        r = await client.req("POST", "/screenshot", { json: { session_id: sid, full_page: a.full_page } });
      return screenshotResult(r, { fullPage: a.full_page, target });
    }
    if (op === "wait") {
      const css = selector(a);
      if (!css)
        return errPw("target_required", "", {
          message: "pw_page(action='wait') needs the element to wait for.",
          fix: "pw_page(action='wait', target='css=#done') — target= (DSL) or selector= (raw CSS) is required.",
        });
      return client.req("POST", "/wait_for", { json: { session_id: sid, selector: css, timeout: 5000 } });
    }
    if (op === "eval") return client.req("POST", "/evaluate", { json: { session_id: sid, script: v } });
    if (op === "extract") {
      const body: Dict = { session_id: sid, max_rows: a.max, offset: a.offset };
      if (a.level === "full") body["styles"] = true;
      const css = selector(a);
      if (css) body["selector"] = css;
      return client.req("POST", "/extract_table", { json: body });
    }
    if (op === "element") {
      const css = selector(a);
      if (!css)
        return errPw("target_required", "", {
          message: "element needs to know WHICH element to describe.",
          fix: "pw_page(action='element', target='css=#save')",
        });
      return client.req("POST", "/element_info", { json: { session_id: sid, selector: css } });
    }
    if (op === "frames") return client.req("GET", "/frames", { params: { session_id: sid } });
    if (op === "text") {
      const body: Dict = { session_id: sid, offset: a.offset };
      const css = selector(a);
      if (css) body["selector"] = css;
      if (a.include_frames) body["include_frames"] = true;
      if (!a.pierce_shadow) body["pierce_shadow"] = false;
      const delay = a.include_frames ? Math.max(client.delaiS, 30) : null;
      return client.req("POST", "/extract_text", { json: body, timeout: delay });
    }
    if (op === "tabs") return client.req("GET", "/list_tabs", { params: { session_id: sid } });
    if (op === "tab_new") {
      if (v) {
        const blocked = await callUrlRefusal(o.appel, v);
        if (blocked !== null) return blocked;
      }
      return client.req("POST", "/new_tab", {
        json: { session_id: sid, url: v, ...(a.switch ? { switch: true } : {}) },
      });
    }
    if (op === "tab_switch" || op === "tab_close")
      return client.req("POST", op === "tab_switch" ? "/switch_tab" : "/close_tab", {
        json: { session_id: sid, tab_index: a.index },
      });
    if (op === "network") {
      const params: Dict = { session_id: sid, last: clampItems(a.max, 50) };
      if (v) params["filter"] = v;
      return client.req("GET", "/network", { params });
    }
    if (op === "pdf") return client.req("POST", "/print_pdf", { json: { session_id: sid } });
    return errPw(
      `action=${JSON.stringify(op)} unknown`,
      "use: inspect|screenshot|wait|eval|extract|text|element|frames|tabs|tab_new|tab_switch|tab_close|network|pdf",
    );
  };
}

/** `pw_dialog`: policy of answer to the next native dialog (accept, dismiss, status, reset). */
export function pwDialog(s: ServicesBrowser) {
  return async (a: DialogArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const action = first(a.action) || "status";
    if (!["accept", "dismiss", "status", "reset"].includes(action))
      return errPw(`action=${JSON.stringify(action)} unknown`, "use: accept|dismiss|status|reset");
    return o.appel.client.req("POST", "/dialog", {
      json: {
        session_id: a.session_id,
        action,
        input_text: a.text,
        times: a.times,
        sticky: a.sticky,
      },
    });
  };
}

/** `pw_wait` on a condition: slices of `/wait_for_dynamic` (baseline passed back) until the deadline, 423/429 = session busy. */
async function waitForCondition(client: BrowserClient, a: WaitArgs, ctx: ContexteAppel): Promise<unknown> {
  const sid = a.session_id;
  const targetDsl = mergeTarget(a.target, a.selector);
  const sel = dslToSelector(targetDsl);
  const by = byNonNull(targetDsl);
  if (!sel && !Object.keys(by).length)
    return errPw(
      "target or selector required for a condition wait",
      "pass target='css=.spinner' (or selector=) and a condition",
    );
  const condition = a.condition;
  if (!CONDITIONS.includes(condition))
    return errPw(`condition=${JSON.stringify(condition)} unknown`, `use: ${CONDITIONS.join("|")}`);
  const maxS = envInteger("PLAYWRIGHT_WAIT_MAX_S", 300);
  const sliceMs = envInteger("PLAYWRIGHT_WAIT_CHUNK_MS", 8000);
  const budget = clamp(a.max_wait_s, 1, maxS);
  const probe = clamp(a.poll_ms, 50, 5000);
  const t0 = performance.now();
  const expiry = t0 + budget * 1000;
  const elapsed = (): number => Math.trunc(performance.now() - t0);
  let baseLine: Dict | null = null;
  let last: Dict = {};
  return new Heartbeat(ctx).avec(async () => {
    for (;;) {
      const rest = expiry - performance.now();
      if (rest <= 0) break;
      const slice = Math.max(200, Math.trunc(Math.min(sliceMs, rest)));
      const payload: Dict = {
        session_id: sid,
        selector: sel,
        condition,
        expected_text: a.expected_text,
        attribute: a.attribute,
        expected_value: a.expected_value,
        timeout: slice,
        poll_interval: probe,
        ...by,
      };
      if (baseLine !== null) payload["baseline"] = baseLine;
      const [code, body] = await client.reqStatus("POST", "/wait_for_dynamic", {
        json: payload,
        timeout: slice / 1000 + 5,
      });
      if (code === 200) {
        const out: Dict = {
          ok: true,
          mode: "condition",
          condition,
          status: body["status"] ?? null,
          selector: sel,
          session_id: sid,
          elapsed_ms: elapsed(),
        };
        for (const k of ["via", "polled_value", "text", "from", "to", "box", "attribute", "value"])
          if (Object.hasOwn(body, k)) out[k] = body[k];
        return out;
      }
      if (code === 408) {
        last = body;
        if (estDict(last["baseline"])) baseLine = last["baseline"];
        continue;
      }
      if (code === 404) return errPw("Session not found", "start one with pw_session(action='start')");
      if (code === 410) return errPw("Session expired", "reopen with pw_session(action='start')");
      if (code === 423 || code === 429) {
        await sleep(300);
        continue;
      }
      return errPw(
        parseServiceError(body)?.fields.error || `wait failed (${code})`,
        "check the selector and that the session is alive",
      );
    }
    return {
      ok: false,
      mode: "condition",
      condition,
      status: "timeout",
      selector: sel,
      session_id: sid,
      timed_out: true,
      via: last["via"] ?? null,
      polled_value: last["polled_value"] ?? null,
      elapsed_ms: elapsed(),
      hint: `condition '${condition}' on '${sel || targetDsl}' not met within ${budget}s — polled_value shows what the element displayed last`,
    };
  });
}

/** `pw_wait`: fixed pause (`seconds`, without a session nor a target) or wait for a condition on a target. */
export function pwWait(s: ServicesBrowser) {
  return async (a: WaitArgs, ctx: ContexteAppel): Promise<unknown> => {
    const seconds = a.seconds;
    if (seconds && seconds > 0 && !(a.session_id && (a.target || a.selector))) {
      const duration = Math.max(0, Math.min(seconds, envInteger("PLAYWRIGHT_WAIT_MAX_S", 300)));
      const t0 = performance.now();
      await new Heartbeat(ctx).avec(() => sleep(duration * 1000));
      return { ok: true, mode: "duration", elapsed_ms: Math.trunc(performance.now() - t0) };
    }
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    if (!a.session_id)
      return errPw(
        "session_id required for a condition wait",
        "pw_wait(session_id=..., target=..., condition='hidden') — or pw_wait(seconds=N) for a fixed pause",
      );
    return waitForCondition(o.appel.client, a, ctx);
  };
}

/** `pw_expect`: assertion on an element (DSL target as `by_*`) or on the page, the request lasting longer than the assertion. */
export function pwExpect(s: ServicesBrowser) {
  return async (a: ExpectArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client } = o.appel;
    const assertion = first(a.action, a.assertion);
    const target = mergeTarget(a.target, a.selector);
    if (!assertion)
      return errPw("action_required", "", {
        message: "pw_expect needs to know WHICH assertion to check.",
        fix: "pw_expect(session_id, action='visible'|'text-equals'|'url-contains'|…). action= (legacy synonym: assertion=) is required.",
      });
    const body: Dict = {
      session_id: a.session_id,
      assertion,
      value: mergeValue(a.value, a.v),
      timeout_ms: a.timeout_ms,
    };
    if (target) Object.assign(body, byNonNull(target));
    return client.req("POST", "/expect", {
      json: body,
      timeout: Math.max(client.delaiS, Math.trunc(a.timeout_ms / 1000) + 5),
    });
  };
}
