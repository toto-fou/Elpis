// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/settings/personal-skins.ts — personal skins on the client: analysis of the elpis-skin block, check and import through the API, fix message, state of the preview modal and events to the root. */
import {
  schemaReponseEnregistrementPerso,
  schemaReponseListePerso,
  schemaRapportPerso,
} from "@elpis/contracts";
import type { CorpsPerso, RapportPerso } from "@elpis/contracts";
import { analyse } from "@elpis/common/couleurs";
import { PREFIXE_PERSO } from "@elpis/contracts";
import { shallowRef } from "vue";

import { z } from "zod";

import type { HttpClient } from "../../platform/http/client";
import type { ApiResult } from "../../platform/http/result";
import { t } from "../../platform/i18n";
import { asObject, isObject } from "../../utils/json-read";
import { translateMockup } from "./skin-mockup";

/** The account's skins changed: the root reloads the list; `apply` carries the id `perso:<id>` to activate. */
export const PERSONAL_SKINS_EVENT = "elpis:skins-perso";
/** Fix request: the root adds `text` to the composer draft, without sending it. */
export const SKIN_CORRECTION_EVENT = "elpis:skin-correction";

let client: HttpClient | null = null;

/** Plugs in the authenticated HTTP client (the root's): required before any call. */
export function configurePersonalSkins(http: HttpClient): void {
  client = http;
}

function http(): HttpClient {
  if (!client) throw new Error("personal skins: configurePersonalSkins() was not called");
  return client;
}

/** No usable response: network, session ended or request aborted (already announced or traced by the client). */
const noResponse = (r: ApiResult<unknown>): boolean =>
  r.type === "network" || r.type === "expired" || r.type === "stale" || r.type === "aborted";

/** Body of an error as JSON, read as is (the `detail` of a validation refusal is an object). */
const rawDetail = (r: ApiResult<unknown>): unknown =>
  "error" in r && isObject(r.error.raw) ? r.error.raw["detail"] : null;

const mockupSchema = z.looseObject({ content: z.string() });

type BlockParse = { ok: true; body: CorpsPerso } | { ok: false; error: string };

/** JSON of the ```elpis-skin block: only the object is required here, the server judges the rest. */
export function parseSkinBlock(text: string): BlockParse {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return {
      ok: false,
      error: t("settings:skins.errors.invalid_json", {
        message: e instanceof Error ? e.message : String(e),
      }),
    };
  }
  if (!isObject(v)) return { ok: false, error: t("settings:skins.errors.object_expected") };
  return { ok: true, body: v as unknown as CorpsPerso };
}

/** Display name of a skin body (never HTML: textContent only). */
export function skinName(body: CorpsPerso): string {
  const label = typeof body.label === "string" ? body.label.trim() : "";
  return label || (typeof body.id === "string" ? body.id : "") || t("settings:skins.default_name");
}

/** Three swatches [rail, background, accent] as numeric colours only, otherwise empty. */
export function skinSwatches(body: CorpsPerso): string[] {
  const light = body.tokens?.light ?? {};
  const raws =
    Array.isArray(body.swatch) && body.swatch.length === 3
      ? body.swatch
      : [light["--rail-bg"], light["--app-bg"], light["--accent"]];
  const safes = raws.map((c) => (typeof c === "string" && analyse(c) ? c.trim() : ""));
  return safes.every(Boolean) ? safes : [];
}

export type VerificationResult = { ok: true; report: RapportPerso } | { ok: false; message: string };

const SENT_KEYS = ["id", "label", "desc", "description", "darkBase", "tokens", "swatch", "sw"] as const;

/** Body sent to the server: only the keys of a skin, never an `overwrite` from the model. */
function sentBody(body: CorpsPerso): Record<string, unknown> {
  const src = body as unknown as Record<string, unknown>;
  return Object.fromEntries(SENT_KEYS.filter((k) => k in src).map((k) => [k, src[k]]));
}

/** Queries `/api/skins/perso/verifier`: the report is always returned with 200, a network failure is a message. */
export async function verifySkin(body: CorpsPerso): Promise<VerificationResult> {
  const r = await http().request(
    "/api/skins/perso/verifier",
    { method: "POST" },
    { json: sentBody(body), schema: schemaRapportPerso },
  );
  if (r.type === "ok") return { ok: true, report: r.value };
  if (noResponse(r)) return { ok: false, message: t("settings:skins.errors.verify_network") };
  if (r.type === "forbidden") return { ok: false, message: t("settings:skins.errors.disabled") };
  return { ok: false, message: t("settings:skins.errors.verify_unexpected") };
}

type ImportResult =
  | { type: "ok"; id: string; replaced: boolean; requested: boolean; applied: boolean }
  | { type: "existe" }
  | { type: "refus"; message: string }
  | { type: "echec"; message: string };

/** Saves the skin for the account; warns the root (`EVT_SKINS_PERSO`) and, with `apply`, activates the skin. */
export async function importSkin(
  body: CorpsPerso,
  options: { overwrite?: boolean; apply?: boolean } = {},
): Promise<ImportResult> {
  const r = await http().request(
    "/api/skins/perso",
    { method: "POST" },
    {
      json: { ...sentBody(body), ...(options.overwrite ? { overwrite: true } : {}) },
      schema: schemaReponseEnregistrementPerso,
    },
  );
  if (noResponse(r)) return { type: "echec", message: t("settings:skins.errors.import_network") };
  if (r.type === "ok") {
    const ok = r.value;
    const id = ok.skin.id;
    const detail: { apply?: string; outcome?: Promise<boolean> } = options.apply
      ? { apply: PREFIXE_PERSO + id }
      : {};
    window.dispatchEvent(new CustomEvent(PERSONAL_SKINS_EVENT, { detail }));
    const applied = options.apply ? await (detail.outcome ?? false) : false;
    return { type: "ok", id, replaced: ok.remplace, requested: options.apply === true, applied };
  }
  if (r.type === "invalid") return { type: "echec", message: t("settings:skins.errors.unexpected") };
  const detail = rawDetail(r);
  if (r.type === "conflict" && asObject(detail)["code"] === "skin_exists") return { type: "existe" };
  if (r.type === "conflict" && typeof detail === "string") return { type: "refus", message: detail };
  if (r.type === "forbidden") return { type: "refus", message: t("settings:skins.errors.disabled") };
  const report = schemaRapportPerso.safeParse(detail);
  if (report.success) return { type: "refus", message: report.data.erreurs.join(" ") };
  return {
    type: "echec",
    message: typeof detail === "string" ? detail : t("settings:skins.errors.import_refused"),
  };
}

/** Feedback sentence of an import, shared by the chat card and the preview modal. */
export function importMessage(r: ImportResult): string {
  if (r.type === "ok") {
    if (r.applied)
      return t(
        r.replaced ? "settings:skins.import.replaced_applied" : "settings:skins.import.imported_applied",
      );
    if (r.requested)
      return t(
        r.replaced
          ? "settings:skins.import.replaced_not_applied"
          : "settings:skins.import.imported_not_applied",
      );
    return t(r.replaced ? "settings:skins.import.replaced" : "settings:skins.import.imported");
  }
  if (r.type === "existe") return t("settings:skins.import.exists");
  return r.message;
}

/** The account's skins and cap; `null` when the feature is cut (403, 404) or without response (already announced by the client); a failed response throws. */
export async function listPersonalSkins(): Promise<{ count: number; max: number } | null> {
  const r = await http().request("/api/skins/perso", {}, { schema: schemaReponseListePerso });
  if (r.type === "ok") return { count: r.value.skins.length, max: r.value.max };
  // Session ended, stale response or feature cut (403, 404): no list, no message; the rest is a failure to report.
  if (
    r.type === "expired" ||
    r.type === "stale" ||
    r.type === "aborted" ||
    r.type === "forbidden" ||
    (r.type === "rejected" && r.status === 404)
  )
    return null;
  throw new Error("[settings] personal skins list unavailable");
}

/** Deletes a skin of the account (id without prefix); warns the root. */
export async function deletePersonalSkin(id: string): Promise<boolean> {
  const r = await http().request("/api/skins/perso/" + encodeURIComponent(id), { method: "DELETE" });
  if (r.type !== "ok") return false;
  window.dispatchEvent(new CustomEvent(PERSONAL_SKINS_EVENT, { detail: {} }));
  return true;
}

const MAX_LABEL_FIX = 40;
const MAX_LINE_FIX = 160;
const shorten = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const OUT_OF_LIST = /^Unknown key |not in the allowed list/;

/** Text added to the draft (never sent): failed errors and contrasts, label truncated, unknown keys counted without being copied. */
export function correctionMessage(body: CorpsPerso, report: RapportPerso): string {
  const unknownCount = report.erreurs.filter((e) => OUT_OF_LIST.test(e)).length;
  const lines = [
    t("settings:skins.fix.intro", { name: shorten(skinName(body), MAX_LABEL_FIX) }),
    "",
    t("settings:skins.fix.errors"),
    ...report.erreurs.filter((e) => !OUT_OF_LIST.test(e)).map((e) => "- " + shorten(e, MAX_LINE_FIX)),
  ];
  if (unknownCount) lines.push(t("settings:skins.fix.unknown", { count: unknownCount }));
  const bad = report.contrastes.filter((c) => !c.ok);
  if (bad.length) {
    lines.push("", t("settings:skins.fix.contrasts"));
    for (const c of bad)
      lines.push(
        t("settings:skins.fix.contrast_line", {
          pair: c.paire,
          mode: t(
            c.mode === "light" ? "settings:skin_preview.mode_light" : "settings:skin_preview.mode_dark",
          ),
          ratio: c.ratio,
          threshold: c.seuil,
        }),
      );
  }
  return lines.join("\n");
}

/** Fix text for an elpis-skin block that could not be read (invalid JSON). */
export function unreadableBlockMessage(error: string): string {
  return t("settings:skins.fix.unreadable", { error: shorten(error, MAX_LINE_FIX) });
}

/** Warns the root to add `text` to the composer draft. */
export function requestCorrection(text: string): void {
  window.dispatchEvent(new CustomEvent(SKIN_CORRECTION_EVENT, { detail: { text } }));
}

/** Composer draft with the fix text appended after an empty line; the existing draft is kept. */
export function draftWithCorrection(draft: string, text: string): string {
  return draft.trim() ? draft.replace(/\s+$/, "") + "\n\n" + text : text;
}

interface SkinPreviewState {
  name: string;
  darkBase: boolean;
  swatches: string[];
  /** Stylesheet validated by the server (empty on a structure error). */
  css: string;
  /** Present for a chat block (importable); absent for an already saved skin. */
  body?: CorpsPerso;
  report?: RapportPerso;
}

/** Skin shown by the preview modal (the same for the chat card and Settings). */
export const skinPreview = shallowRef<SkinPreviewState | null>(null);

/** Preview of a chat block: body and report from the server. */
export function openSkinPreview(body: CorpsPerso, report: RapportPerso): void {
  skinPreview.value = {
    name: skinName(body),
    darkBase: body.darkBase === true,
    swatches: skinSwatches(body),
    css: report.css,
    body,
    report,
  };
}

/** Preview of a saved skin: its stylesheet is read again on the server (owner only). */
export async function openSavedSkinPreview(skin: {
  label: string;
  sw: string[];
  darkBase?: boolean;
  css_url?: string;
}): Promise<boolean> {
  const r = skin.css_url ? await http().text(skin.css_url) : null;
  if (r?.type !== "ok") return false;
  skinPreview.value = {
    name: skin.label,
    darkBase: skin.darkBase === true,
    swatches: skin.sw,
    css: r.value,
  };
  return true;
}

export function closeSkinPreview(): void {
  skinPreview.value = null;
}

const TOKENS_SLOT = '<style id="elpis-jetons"></style>';
const PREVIEW_BODY = '<body class="elpis-skin-perso">';
let previewArtifact: string | null = null;

/** Forgets the mockup read (tests, or a shipped skill updated). */
export function forgetPreviewArtifact(): void {
  previewArtifact = null;
}

/** Mockup `assets/apercu.html` of the shipped `appearance` skill (read once); `null` if not found. */
export async function readPreviewArtifact(): Promise<string | null> {
  if (previewArtifact !== null) return previewArtifact;
  const r = await http().request(
    "/api/skills/file?id=appearance&path=assets/apercu.html&scope=global",
    {},
    { schema: mockupSchema },
  );
  if (r.type !== "ok") return null;
  const content = r.value.content;
  if (!content.includes(TOKENS_SLOT) || !content.includes(PREVIEW_BODY)) return null;
  previewArtifact = content;
  return content;
}

/** Mockup in the interface's language, filled with the stylesheet validated by the server, in light or dark. */
export function composePreview(mockup: string, css: string, dark: boolean): string {
  const safe = css.replace(/<\//g, "<\\/");
  return translateMockup(mockup)
    .replace(TOKENS_SLOT, () => '<style id="elpis-jetons">' + safe + "</style>")
    .replace(PREVIEW_BODY, () => (dark ? '<body class="elpis-skin-perso elpis-app-dark">' : PREVIEW_BODY));
}
