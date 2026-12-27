// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/http-routes.ts — `/api/config`: JSON configuration of the account (public sections of config.json only) with session diagnostics, 200 KB at most. */
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";

import {
  CHEMINS_SI_MOT_DE_PASSE_A_CHANGER,
  dependancesSession,
  getUsernameById,
  ligneUtilisateur,
  METHODES_MUTANTES,
  mustChangePassword,
  sessionUserIdSchema,
  validerSession,
} from "@elpis/auth";
import type { DependancesAuth } from "@elpis/auth";
import { estDict, HttpError, parseJsonNonFinite, warnThrottled } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { config, inUserDb } from "@elpis/config";
import { schemaCorpsConfigCompte } from "@elpis/contracts";
import type { FastifyRequest } from "fastify";

import type { Famille } from "../routes";
import { existe } from "@elpis/skills/chemins";
import { parseBody } from "@elpis/http";
import type { CoreModule } from "../core-module";

const MAX_CONFIG_SIZE = 200_000;
/** JSON files are read as strict UTF-8 with a leading BOM kept, so a file starting with one does not parse. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** PUT /api/config body cap: the config is at most 200,000 characters of compact JSON; margin for UTF-8 and escapes. */
const MAX_CONFIG_BODY = 2 * 1024 * 1024;

/** Sections of config.json that `/api/public-config` already returns without a session: the only ones an account receives or keeps in its file. */
const ACCOUNT_SECTIONS: readonly string[] = ["welcome", "app_info", "login_page"];

/** Copy reduced to `ACCOUNT_SECTIONS`: any other section, present or future, stays on the instance side. */
function accountSections(cfg: Dict): Dict {
  const out: Dict = {};
  for (const key of Object.keys(cfg)) if (ACCOUNT_SECTIONS.includes(key)) out[key] = cfg[key];
  return out;
}

/** The account id of a session (a positive whole number, as the `@elpis/auth` guard reads it): `undefined` when the session holds none, `null` when what it holds is not an account id. */
export function sessionAccountId(read: (key: string) => unknown): number | null | undefined {
  const v = read("user_id");
  if (v === null || v === undefined) return undefined;
  const parsed = sessionUserIdSchema.safeParse(v);
  return parsed.success ? parsed.data : null;
}

/** Valid session and, on a write, an up-to-date password (database failure = 503); `null` otherwise. */
export async function sessionUidAny(req: FastifyRequest, deps: DependancesAuth): Promise<number | null> {
  const uid = sessionAccountId((key) => req.session.get(key));
  if (uid === null || uid === undefined) return null;
  if (!(await validerSession(req.session, uid, dependancesSession(deps))).valide) return null;
  if (!METHODES_MUTANTES.has(req.method)) return uid;
  let row: Awaited<ReturnType<typeof ligneUtilisateur>>;
  try {
    row = await ligneUtilisateur(deps.base, uid);
  } catch (e) {
    warnThrottled("[auth] account row unreadable on a write", e);
    throw new HttpError(503, "Service temporarily unavailable, try again.");
  }
  const filePath = req.url.split("?")[0] ?? "";
  if (row && mustChangePassword(row.must_change_pwd) && !CHEMINS_SI_MOT_DE_PASSE_A_CHANGER.has(filePath))
    return null;
  return uid;
}

/** `read_config_json()`: the object of config.json, `{}` when it is missing, unreadable or not an object. */
export async function readInstanceConfig(filePath: string = config.CONFIG_JSON_PATH): Promise<Dict> {
  if (!(await existe(filePath))) return {};
  try {
    const v: unknown = parseJsonNonFinite(STRICT_UTF8.decode(await readFile(filePath)));
    return estDict(v) ? v : {};
  } catch (e) {
    warnThrottled("[accounts] config.json unreadable, using {}", e);
    return {};
  }
}

const STALE_AFTER_MS = 1000;
let instanceCache: { key: string; value: Dict; a: number } | null = null;

/** `config_view()`: re-read when the `stat` key changes or after a second; a shared view, never modified. */
async function instanceConfigView(filePath: string = config.CONFIG_JSON_PATH): Promise<Dict> {
  let st: BigIntStats;
  try {
    st = await stat(filePath, { bigint: true });
  } catch {
    instanceCache = null;
    return {};
  }
  const key = `${filePath}\u0000${st.mtimeNs}:${st.size}:${st.ino}`;
  const now = performance.now();
  if (instanceCache !== null && instanceCache.key === key && now - instanceCache.a < STALE_AFTER_MS)
    return instanceCache.value;
  const value = await readInstanceConfig(filePath);
  instanceCache = { key, value, a: now };
  return value;
}

/** Any JSON value of the file, `{}` if it is missing or cannot be read. */
export async function readJsonValue(filePath: string): Promise<unknown> {
  if (!(await existe(filePath))) return {};
  try {
    return parseJsonNonFinite(STRICT_UTF8.decode(await readFile(filePath)));
  } catch (e) {
    warnThrottled("[accounts] JSON file unreadable, using {}", e);
    return {};
  }
}

/** `_write_json_atomic`: indented JSON written to `<file>.tmp`, then renamed over the file. */
function writeJsonAtomically(filePath: string, value: unknown): void {
  const text = JSON.stringify(value, null, 2);
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, text, "utf8");
  renameSync(tmp, filePath);
}

interface ConfigDependencies {
  readonly auth: DependancesAuth;
  /** Reads the session's uid (default: `sessionUidAny`). */
  readonly sessionUid?: (req: FastifyRequest) => Promise<number | null>;
}

export function accountConfigPath(uid: number): string {
  return inUserDb("configs", `${uid}.json`);
}

export function createConfigFamily(deps: ConfigDependencies): Famille {
  const sessionUid = deps.sessionUid ?? ((req: FastifyRequest) => sessionUidAny(req, deps.auth));
  const nameOf = async (uid: number | null): Promise<string | null> =>
    uid === null ? null : getUsernameById(deps.auth.base, uid);
  const loggedIn = new WeakMap<FastifyRequest, number>();
  /** Session account (401 otherwise), checked before the body is read, once per request. */
  const loggedInAccount = async (req: FastifyRequest): Promise<number> => {
    const known = loggedIn.get(req);
    if (known !== undefined) return known;
    const uid = await sessionUid(req);
    if (uid === null || !(await nameOf(uid))) throw new HttpError(401, "not logged in");
    loggedIn.set(req, uid);
    return uid;
  };
  return {
    nom: "config",
    routes: [
      {
        methode: "GET",
        chemin: "/api/config",
        processus: ["main"],
        acces: "public",
        traiter: async (req, rep) => {
          const uid = await sessionUid(req);
          const fallback = accountSections(await instanceConfigView());
          const username = await nameOf(uid);
          if (uid === null || !username) throw new HttpError(401, "not logged in");
          const filePath = accountConfigPath(uid);
          if (!(await existe(filePath))) writeJsonAtomically(filePath, fallback);
          const stored = await readJsonValue(filePath);
          let accountCfg: Dict = estDict(stored) ? accountSections(stored) : {};
          if (Object.keys(accountCfg).length === 0) accountCfg = fallback;
          void rep.headers({ "cache-control": "no-cache" });
          return {
            mode: "user",
            editable: true,
            logged_in: true,
            session_user_id: uid,
            db_user_found: true,
            username,
            session_keys: Object.keys(req.session.contenu()),
            config: accountCfg,
          };
        },
      },
      {
        methode: "PUT",
        chemin: "/api/config",
        processus: ["main"],
        acces: "public",
        corps: {
          limite: MAX_CONFIG_BODY,
          message: "config too large",
          avant: async (req) => void (await loggedInAccount(req)),
        },
        traiter: async (req) => {
          const uid = await loggedInAccount(req);
          const { config: cfg } = parseBody(req, schemaCorpsConfigCompte);
          if (JSON.stringify(cfg).length > MAX_CONFIG_SIZE) throw new HttpError(413, "config too large");
          const filePath = accountConfigPath(uid);
          writeJsonAtomically(filePath, accountSections(cfg));
          return { ok: true, path: filePath };
        },
      },
    ],
  };
}

export const module: CoreModule = {
  name: "config",
  routes: (ctx) => createConfigFamily({ auth: ctx.auth }),
};
