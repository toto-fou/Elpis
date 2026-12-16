// SPDX-License-Identifier: MIT
/** apps/core/src/routines/validation.ts — shared validation of a routine (form, API and the routine_save tool). */
import { HttpError, safeSlice } from "@elpis/common";
import type { Dict } from "@elpis/common";
import type { RoutineUpdateBody, RoutineBody } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { clientBuiltinRef } from "@elpis/mcp";

import { exigerMoteurOuvert } from "../llm/acces-moteurs";
import { EngineUnavailable, resolveLlmTarget } from "../llm/cible";
import { connectorKey } from "../llm/moteurs";
import { HttpErrorEn } from "../erreur-bilingue";
import { journal } from "../journal";
import { discoverSkills, userSkillsDir } from "../skills/bibliotheque";
import { validateCron } from "./cron";
import { getRoutine } from "./store";
import type { RoutineFields } from "./store";
import { KEEP_MAX, NOTIFY_ON_VALUES } from "./rows-schema";

const log = journal("routines");

const SKILLS_MAX = 12;
export const PROMPT_MAX = 200_000;

const DECIMAL = /^-?[0-9]+$/;

/** A text field: absent or `null` is `""`; longer than `max` UTF-16 units (when given) is a 400. */
export function boundedText(name: string, value: string | null | undefined, max = 0): string {
  const v = value ?? "";
  if (max && v.length > max)
    throw new HttpErrorEn(
      400,
      `${name} trop long (max ${max} caractères)`,
      `${name} too long (max ${max} characters)`,
    );
  return v;
}

type IdField = number | string | null | undefined;

/** No id: absent, `null`, `0`, `""` or `"0"`. */
function isNoId(v: IdField): v is null | undefined | 0 | "" | "0" {
  return v === undefined || v === null || v === 0 || v === "" || v === "0";
}

/** An id sent as a number or as decimal text (a drop-down list); other text, or one beyond 2^53, is a 400 `message`. */
function idOf(v: number | string, message: string): number {
  if (typeof v === "number") return v;
  const n = DECIMAL.test(v) ? Number(v) : Number.NaN;
  if (!Number.isSafeInteger(n)) throw new HttpError(400, message);
  return n;
}

async function knownSkills(uid: number): Promise<Set<string> | null> {
  let specs;
  try {
    specs = await discoverSkills(await userSkillsDir(uid), { includeLearned: false });
  } catch (e) {
    log.warn(`[routines.skills] compétences illisibles (${String(e)})`);
    return null;
  }
  const ids = new Set<string>();
  for (const sp of specs) {
    ids.add(sp.id || sp.name);
    ids.add(sp.name);
  }
  return ids;
}

/** `_validate_skills`: non-empty, deduplicated identifiers, at most 12, known if discovery answers. */
export async function validateSkills(
  skills: readonly string[] | null | undefined,
  uid: number,
): Promise<string[]> {
  if (skills === undefined || skills === null) return [];
  const out: string[] = [];
  for (const s0 of skills) {
    const s = s0.trim();
    if (!s)
      throw new HttpErrorEn(
        400,
        "skills : identifiants (strings) non vides attendus",
        "skills: non-empty string identifiers expected",
      );
    if (s.length > 200)
      throw new HttpErrorEn(400, "skills : identifiant trop long", "skills: identifier too long");
    if (!out.includes(s)) out.push(s);
  }
  if (out.length > SKILLS_MAX)
    throw new HttpErrorEn(
      400,
      `skills : maximum ${SKILLS_MAX} skills par routine`,
      `skills: at most ${SKILLS_MAX} skills per routine`,
    );
  const known = await knownSkills(uid);
  if (known !== null) {
    const missing = out.filter((s) => !known.has(s));
    if (missing.length)
      throw new HttpErrorEn(
        400,
        "Skill introuvable : " + missing.join(", "),
        "Skill not found: " + missing.join(", "),
      );
  }
  return out;
}

/** A reference field of a chosen server: text, or a number written in decimal (shared servers have integer ids); anything else is absent. */
function referenceText(v: unknown): string {
  if (typeof v === "string") return v;
  return typeof v === "number" ? String(v) : "";
}

/** `_mcp_refs`: the MCP snapshot reduced to references (rebuilt sentinel, id, manifest, name). */
export function mcpReferences(mcp: readonly Dict[]): Dict[] {
  const out: Dict[] = [];
  for (const raw of mcp.slice(0, 64)) {
    const ref = clientBuiltinRef(raw);
    if (ref !== null) {
      out.push({ ...ref });
      continue;
    }
    const entry: Dict = {};
    const id = referenceText(raw["id"]);
    const manifest = referenceText(raw["manifest"]);
    const url = referenceText(raw["url"]);
    const name = referenceText(raw["name"]);
    if (id) {
      entry["id"] = safeSlice(id, 0, 120);
      if (raw["shared"] === true) entry["shared"] = true;
    } else if (manifest) {
      entry["manifest"] = safeSlice(manifest, 0, 120);
      const cats = raw["filter_categories"];
      if (Array.isArray(cats))
        entry["filter_categories"] = cats.filter((c) => typeof c === "string").slice(0, 64);
    } else if (url) entry["url"] = safeSlice(url, 0, 2000);
    else if (!name) continue;
    if (name) entry["name"] = safeSlice(name, 0, 120);
    const type = raw["type"];
    if (typeof type === "string") entry["type"] = safeSlice(type, 0, 16);
    out.push(entry);
  }
  return out;
}

type HistoryFields = Pick<RoutineUpdateBody, "runs_keep" | "notify_keep" | "notify_on">;

/** Runs or notifications kept: a number, or decimal text with blanks around it; `null` and `""` keep all (0). */
function keepCount(k: "runs_keep" | "notify_keep", v: number | string | null): number {
  if (v === null) return 0;
  if (typeof v === "number") return v;
  const text = v.trim();
  if (text === "") return 0;
  if (!DECIMAL.test(text)) throw new HttpErrorEn(400, `${k} : entier attendu`, `${k}: integer expected`);
  return Number(text);
}

/** `_validate_history`: only the keys present; a count is never rounded. */
export function validateHistory(data: HistoryFields): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const k of ["runs_keep", "notify_keep"] as const) {
    const v = data[k];
    if (v === undefined) continue;
    const n = keepCount(k, v);
    if (n < 0 || n > KEEP_MAX)
      throw new HttpErrorEn(
        400,
        `${k} : entre 0 (tous) et ${KEEP_MAX}`,
        `${k}: between 0 (all) and ${KEEP_MAX}`,
      );
    out[k] = n;
  }
  if (data.notify_on !== undefined) {
    const on = (data.notify_on ?? "all").trim().toLowerCase();
    if (!NOTIFY_ON_VALUES.includes(on))
      throw new HttpErrorEn(
        400,
        "notify_on invalide (all | error | none)",
        "notify_on invalid (all | error | none)",
      );
    out["notify_on"] = on;
  }
  return out;
}

/** `_validate_trigger_after`: upstream routine of the same account, never itself; `trigger_after_on` ∈ ok | error | always. */
export async function validateTriggerAfter(
  base: Base,
  data: Pick<RoutineUpdateBody, "trigger_after_id" | "trigger_after_on">,
  uid: number,
  routineId: number | null,
): Promise<[number | null, string]> {
  const raw = data.trigger_after_id;
  let afterId: number | null = null;
  if (!isNoId(raw)) {
    afterId = idOf(raw, "trigger_after_id invalide");
    if (routineId !== null && routineId === afterId)
      throw new HttpErrorEn(
        400,
        "Une routine ne peut pas s'enchaîner après elle-même",
        "A routine cannot be chained after itself",
      );
    if (!(await getRoutine(base, afterId, uid)))
      throw new HttpErrorEn(404, "Routine amont introuvable", "Upstream routine not found");
  }
  const on = data.trigger_after_on ? data.trigger_after_on.trim().toLowerCase() : "ok";
  if (!["ok", "error", "always"].includes(on))
    throw new HttpErrorEn(
      400,
      "trigger_after_on invalide (ok | error | always)",
      "trigger_after_on invalid (ok | error | always)",
    );
  return [afterId, on];
}

/** `_validate_connector`: server visible, enabled and open to the account (`null` = built-in). */
export async function validateConnector(
  base: Base,
  data: Pick<RoutineUpdateBody, "connector_id">,
  uid: number,
): Promise<number | null> {
  const raw = data.connector_id;
  if (isNoId(raw)) return null;
  const cid = idOf(raw, "connector_id invalide");
  try {
    await resolveLlmTarget(uid, cid, null, { strict: true, touch: false });
  } catch (e) {
    if (e instanceof EngineUnavailable) throw new HttpError(400, e.message);
    throw e;
  }
  if (!(await exigerMoteurOuvert(base, uid, connectorKey(cid))))
    throw new HttpErrorEn(403, "Ce serveur ne vous est pas ouvert.", "This server is not open to you.");
  return cid;
}

/** `mcp_servers`, otherwise `active_mcp_servers` or []. */
export function bodyMcp(data: Pick<RoutineUpdateBody, "mcp_servers" | "active_mcp_servers">): Dict[] {
  return data.mcp_servers ?? data.active_mcp_servers ?? [];
}

/** Fields of a creation, validated in a fixed order. */
export async function buildRoutineFields(base: Base, data: RoutineBody, uid: number): Promise<RoutineFields> {
  const name = data.name.trim();
  if (!name) throw new HttpErrorEn(400, "Nom requis", "Name required");
  const rawCron = ((data.cron_expr ?? "") || (data.cron ?? "")).trim();
  const cronExpr = rawCron ? validateCron(rawCron) : "";
  const mcp = mcpReferences(bodyMcp(data));
  const [afterId, afterOn] = await validateTriggerAfter(base, data, uid, null);
  const history = validateHistory(data);
  const model = boundedText("model", data.model, 200) || null;
  const connectorId = await validateConnector(base, data, uid);
  const systemPrompt = boundedText("system_prompt", data.system_prompt, PROMPT_MAX);
  const taskPrompt = boundedText("task_prompt", data.task_prompt, PROMPT_MAX);
  const skills = await validateSkills(data.skills, uid);
  return {
    name: safeSlice(name, 0, 200),
    cron_expr: cronExpr,
    model,
    connector_id: connectorId,
    system_prompt: systemPrompt,
    task_prompt: taskPrompt,
    mcp_servers: mcp,
    skills,
    thinking_mode: data.thinking_mode === true,
    enabled: data.enabled === undefined ? true : data.enabled === true,
    trigger_after_id: afterId,
    trigger_after_on: afterOn,
    agents_enabled: false,
    runs_keep: history["runs_keep"] ?? 0,
    notify_on: history["notify_on"] ?? "all",
    notify_keep: history["notify_keep"] ?? 0,
  };
}
