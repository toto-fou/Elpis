// SPDX-License-Identifier: MIT
/** services/browser/src/gestures.ts — page helpers of the gestures: native select, upload files, way back after a failed gesture, wait after an action, tree items, drag and drop. */
import path from "path";
import type { Locator, Page } from "playwright";

import type { ServiceContext } from "./context.ts";
import { locatorFromParams, smartResolveLocator } from "./locator.ts";
import { isErrorPage } from "./nav_util.ts";
import { codedError } from "./request.ts";
import type { TargetParams } from "./result_util.ts";
import { networkQuiet, noteFailure, tolerated } from "./best-effort.ts";

/** Upload file ready for setInputFiles. */
interface UploadFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** File as the tool host sends it, before validation. */
interface UploadedFile {
  name?: unknown;
  content_base64?: unknown;
  mime_type?: unknown;
}

/** Wanted option of a <select>: a text, or a list for a <select multiple>. */
type WantedOption = string | string[];

/** Option wanted by value, by label, or guessed (value/text). */
interface WantedOptions {
  option_value?: WantedOption;
  option_label?: WantedOption;
  value?: WantedOption;
  text?: WantedOption;
}

interface OptionChoice extends WantedOptions {
  timeout?: number;
}

/** Option of a <select> read in the page. */
interface ReadOption {
  i: number;
  value: string;
  label: string;
  disabled: boolean;
}

/** Option kept; `values` and `labels` for a <select multiple>. */
export interface ChosenOption {
  value: string;
  label: string;
  index: number;
  values?: string[];
  labels?: string[];
}

/** Element read as a native <select> (the others have no `options`). */
type MaybeSelect = HTMLElement & Partial<Pick<HTMLSelectElement, "options" | "multiple">>;

/** Wait after an action: milliseconds, 'network', 'selector:<css>' or 'text:<text>'. */
export type PostActionWait = number | string;

/** Gesture tried on a tree item, and whether it gave the wanted state. */
interface ExpandAttempt {
  via: string;
  ok: boolean;
  error?: string;
}

/** Tree item before and after expandTreeItem; `method`: the gesture that worked, null if none. */
interface Expansion {
  expanded_before: boolean | null;
  expanded: boolean | null;
  method: string | null;
  attempts: ExpandAttempt[];
  warning?: string;
}

/** Fields of an action body that performDrag reads. */
interface DragBody {
  to?: TargetParams | null;
  target_selector?: string;
  direction?: string;
  amount?: number;
}

/** Drag done: means, resolved destination, or applied offset. */
export interface Drag {
  method: string;
  destination?: string | null;
  dragto_error?: string;
  dx?: number;
  dy?: number;
}

// Upload files: contents sent by the tool host (read in the account's sandbox), never a path of the server.
export function fichiersUpload(files: unknown): UploadFile[] {
  if (!Array.isArray(files) || files.length === 0)
    throw codedError("files_required", "upload needs files: a list of {name, content_base64, mime_type?}.", {
      fix: "pw_act(session_id, action='upload', target='css=input[type=file]', files=['report.pdf']) — paths inside your sandbox /work.",
    });
  return files.map((f: UploadedFile | null, i: number) => {
    if (
      !f ||
      typeof f !== "object" ||
      typeof f.name !== "string" ||
      !f.name.trim() ||
      typeof f.content_base64 !== "string"
    )
      throw codedError(
        "invalid_files",
        `files[${i}] must be {name, content_base64, mime_type?}; server paths are not accepted.`,
      );
    const mimeType =
      typeof f.mime_type === "string" && f.mime_type ? f.mime_type : "application/octet-stream";
    return { name: path.basename(f.name.trim()), mimeType, buffer: Buffer.from(f.content_base64, "base64") };
  });
}

// A selectOption that matches nothing burns its whole timeout: the options are read once and the choice is made here (exact value or label, then looser); an unknown one lists the labels.
export async function selectOptionSmart(
  locator: Locator,
  { option_value, option_label, value, text, timeout = 10000 }: OptionChoice,
): Promise<ChosenOption> {
  const lu = await locator
    .evaluate((el: MaybeSelect) => {
      if (!el.options) return null;
      return {
        multiple: el.multiple,
        opts: Array.from(el.options).map((o, i) => ({
          i,
          value: o.value,
          label: (o.text || "").trim(),
          disabled: !!o.disabled,
        })),
      };
    })
    .catch(tolerated("gestes.evaluate", null));
  if (lu === null) {
    const tag = await locator
      .evaluate((el) => el.tagName.toLowerCase())
      .catch(tolerated("gestes.evaluate", "?"));
    const e: Error & { notASelect?: boolean; code?: string } = new Error(
      `select: <${tag}> is not a native <select>. For a custom dropdown ` +
        `(div/ul/role=listbox) use action="pick", which opens it and clicks the option.`,
    );
    e.notASelect = true;
    e.code = "not_a_select";
    throw e;
  }
  const opts = lu.opts;
  const pick = (pred: (o: ReadOption) => boolean) => opts.find((o) => !o.disabled && pred(o));
  // Wanted option: by value (option_value), by label (option_label), else a guessed value or label (value/text).
  const find = ({ option_value, option_label, value, text }: WantedOptions) => {
    let hit: ReadOption | null | undefined = null;
    if (option_value) hit = pick((o) => o.value === option_value);
    else if (option_label) {
      const w = String(option_label).trim();
      hit =
        pick((o) => o.label === w) ||
        pick((o) => o.label.toLowerCase() === w.toLowerCase()) ||
        pick((o) => o.label.toLowerCase().includes(w.toLowerCase()));
    }
    if (!hit) {
      const w = String(value || text || "").trim();
      if (w) {
        hit =
          pick((o) => o.value === w) ||
          pick((o) => o.label === w) ||
          pick((o) => o.label.toLowerCase() === w.toLowerCase()) ||
          pick((o) => o.value.toLowerCase() === w.toLowerCase()) ||
          pick((o) => o.label.toLowerCase().includes(w.toLowerCase()));
      }
    }
    return hit;
  };
  const missingOption = (wanted: WantedOption) =>
    codedError(
      "option_not_found",
      `No <option> matching "${wanted}". Available: ` +
        opts
          .slice(0, 12)
          .map((o) => `"${o.label}"(${o.value})`)
          .join(", ") +
        (opts.length > 12 ? `, … ${opts.length - 12} more` : ""),
      {
        options: opts
          .slice(0, 30)
          .map((o) => ({ label: o.label, value: o.value, ...(o.disabled ? { disabled: true } : {}) })),
        fix: "Pass option_label= with one of the labels in `options` (or option_value= with its value).",
      },
    );
  // <select multiple>: a list (or texts separated by commas, unless they form an option) selects each named option.
  const field = (["option_value", "option_label", "value", "text"] as const).find(
    (k) => ({ option_value, option_label, value, text })[k],
  );
  const raw = field ? { option_value, option_label, value, text }[field] : null;
  const list = Array.isArray(raw)
    ? raw.map(String).filter(Boolean)
    : lu.multiple && typeof raw === "string" && raw.includes(",") && !find({ [field!]: raw })
      ? raw
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean)
      : null;
  if (list && (lu.multiple || list.length > 1)) {
    if (!lu.multiple)
      throw codedError("multiple_not_allowed", `This <select> takes one option; ${list.length} were given.`, {
        fix: "Pass a single option_label= (or option_value=).",
      });
    const hits = list.map((w): [string, ReadOption | null | undefined] => [w, find({ [field!]: w })]);
    const missingTouch = hits.find(([, h]) => !h);
    if (missingTouch) throw missingOption(missingTouch[0]);
    const kept = [...new Map(hits.map(([, h]): [number, ReadOption] => [h!.i, h!])).values()];
    await locator.selectOption(
      kept.map((h) => ({ index: h.i })),
      { timeout },
    );
    return {
      value: kept.map((h) => h.value).join(","),
      label: kept.map((h) => h.label).join(", "),
      index: kept[0]!.i,
      values: kept.map((h) => h.value),
      labels: kept.map((h) => h.label),
    };
  }
  const single: WantedOptions = list ? { [field!]: list[0] } : { option_value, option_label, value, text };
  const hit = find(single);
  if (!hit)
    throw missingOption(
      single.option_value || single.option_label || single.value || single.text || "(none)",
    );
  await locator.selectOption({ index: hit.i }, { timeout });
  return { value: hit.value, label: hit.label, index: hit.i };
}

// Address of the tab after a failed goto, once the error page of the browser is committed (1 s at most).
export async function urlAfterFailure(page: Page, before: string): Promise<string> {
  const fin = Date.now() + 1000;
  for (;;) {
    let url: string;
    try {
      url = page.url();
    } catch (e) {
      noteFailure("gestes.urlApresEchec", e);
      return before;
    }
    if (url !== before || Date.now() >= fin) return url;
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** After a failed goto the browser shows its error page in place of `before`: the tab goes back to it, until `expiry`; final address, and whether it is back. */
export async function backFromFailure(
  page: Page,
  before: string,
  expiry: number,
): Promise<{ landed: string; restored: boolean }> {
  const errorUrl = await urlAfterFailure(page, before);
  if (!isErrorPage(errorUrl) || !before || before === "about:blank" || isErrorPage(before))
    return { landed: errorUrl, restored: false };
  await page.waitForLoadState("load", { timeout: 1000 }).catch(tolerated("gestes.waitForLoadState"));
  const timeout = Math.max(1000, Math.min(15000, expiry - Date.now()));
  await page.goBack({ waitUntil: "domcontentloaded", timeout }).catch(tolerated("gestes.goBack"));
  const landed = await urlAfterFailure(page, errorUrl);
  return { landed, restored: !isErrorPage(landed) };
}

/** A requested `wait_after` that did not hold; the action itself had already been performed. */
export class WaitAfterError extends Error {
  override name = "WaitAfterError";
  constructor(waited: string, cause: unknown) {
    const why = cause instanceof Error ? (cause.message.split("\n")[0] ?? "") : "unknown failure";
    super(`wait_after "${waited}" failed after the action was performed: ${why}`, { cause });
  }
}

export async function postActionWait(
  page: Page,
  wait_after: PostActionWait | null | undefined,
): Promise<void> {
  if (!wait_after) return;
  if (typeof wait_after === "number") await page.waitForTimeout(wait_after);
  else if (wait_after === "network") await networkQuiet(page, 6000);
  else if (typeof wait_after === "string" && wait_after.startsWith("selector:")) {
    const sel = wait_after.replace("selector:", "");
    await page
      .waitForSelector(sel, { state: "visible", timeout: 12000 })
      .catch((e: unknown) => Promise.reject(new WaitAfterError(wait_after, e)));
  } else if (typeof wait_after === "string" && wait_after.startsWith("text:")) {
    const txt = wait_after.replace("text:", "");
    await page
      .waitForFunction((t) => document.body.textContent.includes(t), txt, { timeout: 12000 })
      .catch((e: unknown) => Promise.reject(new WaitAfterError(wait_after, e)));
  }
}

async function readExpanded(locator: Locator): Promise<boolean | null> {
  return locator
    .evaluate((el) => {
      const a = el.getAttribute("aria-expanded");
      if (a !== null) return a === "true";
      const cls = typeof el.className === "string" ? el.className : "";
      if (/(^|\s)[\w-]*(open|expanded)[\w-]*(\s|$)/i.test(cls)) return true;
      if (/(^|\s)[\w-]*(closed|collapsed)[\w-]*(\s|$)/i.test(cls)) return false;
      return null;
    })
    .catch(tolerated("gestes.evaluate", null));
}

// A click may only SELECT a tree item (GWT CellTree): the toggle icon, the arrow keys, the double click and the click are tried in turn, the state checked after each.
export async function expandTreeItem(
  page: Page,
  locator: Locator,
  wantOpen: boolean,
  timeout: number,
): Promise<Expansion> {
  const before = await readExpanded(locator);
  if (before === wantOpen) return { expanded_before: before, expanded: before, method: "noop", attempts: [] };
  const t = Math.min(timeout || 5000, 5000);
  const gestures: [string, () => Promise<unknown>][] = [
    [
      "toggle",
      async () => {
        const tg = locator
          .locator(
            'img, svg, [class*="Image"], [class*="image"], [class*="toggle"], [class*="Toggle"], [class*="caret"], [class*="expand"], [class*="arrow"], [class*="twist"]',
          )
          .first();
        if ((await tg.count().catch(tolerated("gestes.count", 0))) === 0) throw new Error("no toggle child");
        await tg.click({ timeout: t });
      },
    ],
    [
      "keyboard",
      async () => {
        await locator.focus({ timeout: t }).catch(() => locator.click({ timeout: t }));
        await page.keyboard.press(wantOpen ? "ArrowRight" : "ArrowLeft");
      },
    ],
    ["dblclick", async () => locator.dblclick({ timeout: t })],
    ["click", async () => locator.click({ timeout: t })],
  ];
  const attempts: ExpandAttempt[] = [];
  for (const [via, fn] of gestures) {
    try {
      await fn();
    } catch (e) {
      attempts.push({ via, ok: false, error: String((e as Error).message || e).slice(0, 80) });
      continue;
    }
    await page.waitForTimeout(250);
    const now = await readExpanded(locator);
    attempts.push({ via, ok: now === wantOpen });
    if (now === wantOpen) return { expanded_before: before, expanded: now, method: via, attempts };
  }
  return {
    expanded_before: before,
    expanded: await readExpanded(locator),
    method: null,
    attempts,
    warning:
      'state did not change — check with pw_page(action="inspect"), or navigate directly (goto …#!Page)',
  };
}

// Synthetic HTML5 events with one shared DataTransfer, for pages that listen to dragstart/drop without following the mouse.
async function html5DragDrop(srcLoc: Locator, dstLoc: Locator): Promise<boolean> {
  const dstHandle = await dstLoc
    .elementHandle({ timeout: 2000 })
    .catch(tolerated("gestes.elementHandle", null));
  if (!dstHandle) return false;
  return srcLoc
    .evaluate((src, dst) => {
      const dt = new DataTransfer();
      const fire = (el: Element, type: string) =>
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      fire(src, "dragstart");
      fire(dst, "dragenter");
      fire(dst, "dragover");
      fire(dst, "drop");
      fire(src, "dragend");
      return true;
    }, dstHandle)
    .catch(tolerated("gestes.evaluate", false));
}

/** Offset in pixels of a direction; `fallback` when it is absent or unknown. */
export function offset(direction: string | undefined, amount: number, fallback = "down"): [number, number] {
  const axes: Record<string, [number, number]> = {
    down: [0, amount],
    up: [0, -amount],
    right: [amount, 0],
    left: [-amount, 0],
  };
  return axes[direction ?? fallback] ?? axes[fallback]!;
}

// dragTo (pointer) first, then HTML5 events; without a destination, an offset in pixels.
export async function performDrag(
  ctx: ServiceContext,
  page: Page,
  srcLoc: Locator,
  body: DragBody | null | undefined,
  timeout: number,
): Promise<Drag> {
  const { to, target_selector, direction, amount } = body || {};
  let dstLoc: Locator | null = null,
    dstVia: string | null = null;
  if (
    to &&
    typeof to === "object" &&
    Object.values(to).some((v) => v !== undefined && v !== null && v !== "")
  ) {
    dstLoc = await locatorFromParams(ctx, page, to, null);
    dstVia = "official";
  }
  if (!dstLoc && target_selector) {
    const r = await smartResolveLocator(page, target_selector).catch(
      tolerated("gestes.smartResolveLocator", null),
    );
    if (r && r.locator) {
      dstLoc = r.locator;
      dstVia = `smart:${r.strategy || "selector"}`;
    }
  }
  if (dstLoc) {
    let dragErr: string | null = null;
    try {
      await srcLoc.dragTo(dstLoc, { timeout });
    } catch (e) {
      dragErr = String((e as Error).message || e).slice(0, 120);
    }
    if (!dragErr) return { method: "dragTo", destination: dstVia };
    if (await html5DragDrop(srcLoc, dstLoc))
      return { method: "html5-events", destination: dstVia, dragto_error: dragErr };
    throw new Error(`drag failed: ${dragErr}`);
  }
  if (!direction && amount === undefined)
    throw new Error("drag needs a destination (to=/target_selector=) or an offset (direction=/amount=)");
  const [dx, dy] = offset(direction, amount ?? 100, "right");
  const box = await srcLoc.boundingBox();
  if (!box) throw new Error("drag source has no bounding box (hidden?)");
  const cx = box.x + box.width / 2,
    cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + dx, cy + dy, { steps: 15 });
  await page.mouse.up();
  return { method: "offset", dx, dy };
}
