// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/browser/elements.ts — `pw_find`, `pw_act` (AX memory before and after the gesture) and `pw_chain`: DSL targets translated for the service. */
import { estDict } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { Base } from "@elpis/db";
import { messageErreur } from "@elpis/mcp";
import {
  buildLocatorPayload,
  clampItems,
  dslToByKw,
  dslToSelector,
  errPw,
  first,
  mergeTarget,
  mergeValue,
  parseTargetDsl,
  recordAction,
  waitPayload,
} from "@elpis/browser";
import type { ContexteAppel } from "@elpis/mcp-tools";

import { openCall, activeTabReminder, callUrlRefusal, urlAfter } from "./call";
import type { ServicesBrowser } from "./call";
import { uploadFiles } from "./fichiers";
import type {
  pwActArgumentsSchema,
  pwChainArgumentsSchema,
  pwFindArgumentsSchema,
} from "./browser-arguments-schema";
import type { z } from "zod";

type FindArgs = z.output<typeof pwFindArgumentsSchema>;
type ActArgs = z.output<typeof pwActArgumentsSchema>;
type ChainArgs = z.output<typeof pwChainArgumentsSchema>;

const NAV: Readonly<Record<string, string>> = {
  goto: "goto",
  back: "back",
  forward: "forward",
  reload: "reload",
};
const GESTURES: Readonly<Record<string, string>> = {
  click: "click",
  fill: "fill",
  type: "type",
  clear: "clear",
  press: "press",
  select: "select_option",
  hover: "hover",
  check: "check",
  uncheck: "uncheck",
  focus: "focus",
  scroll: "scroll",
  scroll_to: "scroll_into_view",
  dblclick: "double_click",
  rclick: "right_click",
  upload: "upload",
  drag: "drag",
  expand: "expand",
  collapse: "collapse",
};
const BY_DSL: readonly (readonly [string, string])[] = [
  ["role", "by_role"],
  ["name", "by_name"],
  ["text", "by_text"],
  ["label", "by_label"],
  ["placeholder", "by_placeholder"],
  ["test_id", "by_test_id"],
  ["alt", "by_alt"],
  ["title", "by_title"],
  ["css", "by_css"],
  ["xpath", "by_xpath"],
];

/** Order of the `by_*` in the body of a `pw_act` gesture. */
const BY_ACT = [
  "by_role",
  "by_name",
  "by_text",
  "by_label",
  "by_placeholder",
  "by_test_id",
  "by_css",
  "by_xpath",
  "by_alt",
  "by_title",
] as const;

/** Non-null `by_*` fields of a DSL target. */
export function byNonNull(target: string): Dict {
  return Object.fromEntries(Object.entries(dslToByKw(target)).filter(([, v]) => v !== null));
}

/** `pw_find`: light inspection without a target; else `/locator` (the DSL first, `max_items` over `max`). */
export function pwFind(s: ServicesBrowser) {
  return async (a: FindArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client } = o.appel;
    const target = mergeTarget(a.target, a.selector);
    const singles = [a.role, a.text, a.label, a.placeholder, a.test_id, a.css, a.xpath, a.alt, a.title];
    if (!target && !singles.some((v) => v)) {
      const params: Dict = { session_id: a.session_id, level: "lite" };
      if (a.max_items) params["max_items"] = clampItems(a.max_items);
      return client.req("GET", "/smart_inspect", { params });
    }
    const [payload] = buildLocatorPayload({
      target,
      role: a.role,
      name: a.name,
      text: a.text,
      label: a.label,
      placeholder: a.placeholder,
      test_id: a.test_id,
      css: a.css,
      xpath: a.xpath,
      alt: a.alt,
      title: a.title,
      nth: a.nth,
      max: a.max_items ? clampItems(a.max_items) : a.max,
    });
    payload["session_id"] = a.session_id;
    if (a.include_frames) payload["include_frames"] = true;
    return client.req("POST", "/locator", { json: payload });
  };
}

/** A value as text: itself when it is one, `""` otherwise. */
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** The first non-empty text among the `keys` of `d` (a locator resolved from the arguments or a target), `""` otherwise. */
function textOf(d: Dict, ...keys: string[]): string {
  for (const k of keys) if (text(d[k])) return text(d[k]);
  return "";
}

/** Role and name kept for the AX memory of a gesture: its fields, then what the gesture implies. */
function roleAndName(gesture: string, resolved: Dict): [string, string] {
  let role = textOf(resolved, "role");
  let name = textOf(resolved, "name", "text", "label", "placeholder", "test_id");
  if (!role) {
    if (gesture === "fill" || gesture === "type") role = "textbox";
    else if (
      (gesture === "click" || gesture === "dblclick") &&
      textOf(resolved, "text", "label", "test_id", "css")
    )
      role = "button";
    else if (gesture === "select") role = "combobox";
    else if (gesture === "check" || gesture === "uncheck") role = "checkbox";
    else role = "generic";
  }
  if (!name)
    name = textOf(resolved, "css", "xpath") || (textOf(resolved, "ref") && `ref:${textOf(resolved, "ref")}`);
  return [role, name];
}

/** `pw_act`: `pick` (any dropdown list), navigation (address guard; neither element nor AX transition), gestures on a target (`nth`, `strict`, files of the sandbox for `upload`; AX transition when they change page); the page is joined to the result. */
export function pwAct(s: ServicesBrowser) {
  return async (a: ActArgs, ctx: ContexteAppel): Promise<unknown> => {
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client, ax } = o.appel;
    const sid = a.session_id;
    const gesture = first(a.action, a.do);
    const v = mergeValue(a.value, a.v);
    const target = mergeTarget(a.target, a.selector);
    const urlBefore = ax !== null ? await client.axGetCurrentUrl(sid) : "";
    const observe = a.observe;
    if (gesture === "pick") {
      const sel = dslToSelector(target);
      if (!sel)
        return errPw("target_required", "", {
          message: "pick needs to know WHICH dropdown to open.",
          fix: "pw_act(session_id, action='pick', target='css=#city', option_label='Lyon')",
        });
      if (!first(a.option_label, a.option_value, v))
        return errPw("option_required", "", {
          message: "pick needs the option to choose.",
          fix: "pass option_label='<visible text>' (or option_value=).",
        });
      const text = a.option_label || v || "";
      const r = await client.req("POST", "/handle_dropdown", {
        json: {
          session_id: sid,
          selector: sel,
          option_text: text,
          option_value: a.option_value || "",
          search_text: text,
        },
        timeout: Math.max(client.delaiS, 25),
      });
      return client.finishAct(await activeTabReminder(client, sid, r), sid, observe, a.max_items);
    }
    if (Object.hasOwn(NAV, gesture)) {
      const url = a.url;
      if (gesture === "goto") {
        const blocked = await callUrlRefusal(o.appel, url);
        if (blocked !== null) return blocked;
      }
      const r = await client.req("POST", "/action", {
        json: { session_id: sid, type: NAV[gesture], url, ...waitPayload(a.wait_after) },
        timeout: Math.max(client.delaiS, 75),
      });
      return client.finishAct(r, sid, observe, a.max_items);
    }
    if (!gesture)
      return errPw("action_required", "", {
        message: "pw_act needs to know WHICH gesture to perform.",
        fix: "pw_act(session_id, action='click'|'fill'|'press'|'goto'|…, target='role=button|name=Login'). action= (legacy synonym: do=) is required.",
      });
    if (!Object.hasOwn(GESTURES, gesture))
      return errPw(
        `action=${JSON.stringify(gesture)} unknown`,
        `use: ${[...Object.keys(GESTURES), ...Object.keys(NAV), "pick"].join("|")}`,
      );
    const [payload, resolved] = buildLocatorPayload({
      target,
      role: a.role,
      name: a.name,
      text: a.text,
      label: a.label,
      placeholder: a.placeholder,
      test_id: a.test_id,
      css: a.css,
      xpath: a.xpath,
      alt: a.alt,
      title: a.title,
      ref: a.ref,
    });
    const direction = a.direction;
    const amount = a.amount;
    const type =
      gesture === "scroll" && target && !direction && amount === 0 ? "scroll_into_view" : GESTURES[gesture];
    const body: Dict = { session_id: sid, type, ref: payload["ref"] };
    for (const by of BY_ACT) body[by] = payload[by];
    Object.assign(body, {
      text: v || null,
      value: v || null,
      key: v || null,
      ...waitPayload(a.wait_after),
    });
    if (a.option_label) body["option_label"] = a.option_label;
    if (a.option_value) body["option_value"] = a.option_value;
    if (typeof payload["nth"] === "number") body["nth"] = payload["nth"];
    if (a.strict === true) body["strict"] = true;
    if (gesture === "upload") {
      const f = await uploadFiles(a.files, o.appel.username);
      if ("refus" in f) return f.refus;
      body["files"] = f.fichiers;
    }
    if (direction) body["direction"] = direction;
    if (amount !== 0) body["amount"] = amount;
    if (a.position !== null) body["position"] = a.position;
    if (gesture === "drag") {
      const target_ = mergeTarget(a.to, "");
      if (target_) {
        body["to"] = byNonNull(target_);
        const selTo = dslToSelector(target_);
        if (selTo) body["target_selector"] = selTo;
      } else if (!(direction || amount !== 0))
        return errPw("drag_destination_required", "", {
          message: "drag needs WHERE to drop.",
          fix: "pw_act(session_id, action='drag', target='css=#a', to='css=#b') — or direction=/amount= for an offset.",
        });
    }
    const fallback = dslToSelector(target);
    if (fallback) body["selector"] = fallback;
    const r = await activeTabReminder(client, sid, await client.req("POST", "/action", { json: body }));
    if (ax !== null) {
      try {
        const after = await urlAfter(client, r, sid);
        const [role, name] = roleAndName(gesture, resolved);
        if (name)
          await recordAction(ax, {
            url: after,
            role,
            name,
            result: r,
            locatorKw: resolved,
            urlBefore,
            ancestors: estDict(r) && Array.isArray(r["ancestors"]) ? r["ancestors"] : [],
          });
      } catch (e) {
        s.journal.warn(`[ax-hook] hook exception: ${messageErreur(e)}`);
      }
    }
    return client.finishAct(r, sid, observe, a.max_items);
  };
}

/** Step of `pw_chain` for the service: verb as `type`, DSL target as `by_*` plus the fallback selector, `v`/`value` to `key`, `value` or `text`. */
function step(rawStep: Dict): Dict {
  const e: Dict = { ...rawStep };
  const acquire = (k: string): unknown => {
    const v = Object.hasOwn(e, k) ? e[k] : null;
    delete e[k];
    return v;
  };
  const verb = text(acquire("do")) || text(acquire("type")) || text(acquire("action"));
  if (verb) e["type"] = verb;
  const target = e["target"];
  if (typeof target === "string" && target) {
    const d = parseTargetDsl(target);
    const field = (k: string): string => text(d[k]);
    if (field("ref")) e["ref"] = field("ref");
    for (const [k, by] of BY_DSL) if (field(k)) e[by] = field(k);
    if (typeof d["nth"] === "number") e["nth"] = d["nth"];
    const fallback = field("ref")
      ? `ref:${field("ref")}`
      : field("test_id")
        ? `[data-testid="${field("test_id")}"]`
        : field("label")
          ? `label=${field("label")}`
          : field("placeholder")
            ? `placeholder=${field("placeholder")}`
            : field("text") ||
              field("css") ||
              (field("xpath") ? `xpath=${field("xpath")}` : field("role") && field("name"));
    // Target without a key (`#results`, a text): the service reads it as a selector or a text, it is never lost.
    const bare = Object.keys(d).length === 0 ? target.trim() : "";
    if ((fallback || bare) && !Object.hasOwn(e, "selector")) e["selector"] = fallback || bare;
    delete e["target"];
  }
  const choice = e["type"] === "select" || e["type"] === "select_option";
  let v = acquire("v");
  if (v === null && !choice) v = acquire("value");
  if (v !== null) {
    const key = e["type"] === "press" ? "key" : choice ? "value" : "text";
    if (e[key] === undefined || e[key] === null || e[key] === "") e[key] = v;
  }
  return e;
}

/** Steps of `/chain` that changed page (`navigated`, `url_before`, `url`), learnt by the AX memory as a pw_act gesture is. */
async function learnSteps(s: ServicesBrowser, ax: Base, actions: Dict[], r: unknown): Promise<void> {
  if (!estDict(r) || !Array.isArray(r["results"])) return;
  for (const res of r["results"] as unknown[]) {
    if (!estDict(res) || res["navigated"] !== true || res["success"] === false) continue;
    const rawStep = actions[Number(res["step"])];
    if (!estDict(rawStep)) continue;
    try {
      const resolved = parseTargetDsl(
        mergeTarget(rawStep["target"] as string, rawStep["selector"] as string),
      );
      const gesture = String(first(rawStep["do"], rawStep["action"], rawStep["type"]) || res["action"] || "");
      const [role, name] = roleAndName(gesture, resolved);
      if (name)
        await recordAction(ax, {
          url: String(res["url"] ?? ""),
          role,
          name,
          result: res,
          locatorKw: resolved,
          urlBefore: String(res["url_before"] ?? ""),
        });
    } catch (e) {
      s.journal.warn(`[ax-hook] chain step hook exception: ${messageErreur(e)}`);
    }
  }
}

/** `pw_chain`: steps translated and played in one round trip (`/chain`), those that navigated learnt (AX memory), the page joined to the result. */
export function pwChain(s: ServicesBrowser) {
  return async (a: ChainArgs, ctx: ContexteAppel, rawArgs: Dict): Promise<unknown> => {
    const o = await openCall(ctx, s, a.session_id);
    if (o.refus !== null) return o.refus;
    const { client, ax } = o.appel;
    const actions = (Array.isArray(rawArgs["actions"]) ? rawArgs["actions"] : a.actions) as Dict[];
    if (!actions.length) return errPw("actions[] required", "pass a non-empty list of action steps");
    const r = await client.req("POST", "/chain", {
      json: {
        session_id: a.session_id,
        actions: actions.map(step),
        stop_on_error: a.stop_on_error,
        screenshot_on_fail: a.screenshot_on_fail,
      },
      timeout: Math.max(client.delaiS, 60),
    });
    if (ax !== null) await learnSteps(s, ax, actions, r);
    return client.finishAct(r, a.session_id, a.observe, a.max_items);
  };
}
