// SPDX-License-Identifier: MIT
/** apps/core/src/tools/mcp/library.ts — MCP servers the administrators offer to the accounts (stdio refused), and the test of any server, looked for behind its address when its connection is not known; served by the chat and by the console. */
import { isDeepStrictEqual } from "node:util";

import { ligneUtilisateur, readUserSettings } from "@elpis/auth";
import { bestEffort, estDict, fixedText, HttpError, safeSlice, trimEndChars } from "@elpis/common";
import type { Dict } from "@elpis/common";
import { schemaCorpsServeurPartage, schemaCorpsTestMcp } from "@elpis/contracts";
import type { CorpsServeurPartage, SettingChange } from "@elpis/contracts";
import type { Base } from "@elpis/db";
import { parseBody, parseInput, parseParams, textParam } from "@elpis/http";
import {
  AUTH_MODES,
  course,
  createShared,
  DEFAULT_HEADER_NAME,
  deleteShared,
  etatSansSecret,
  getShared,
  headerNameOk,
  HTTP_TYPES,
  InvalidPair,
  invaliderMcp,
  listShared,
  load as loadManifest,
  marquerConfiance,
  mergePersonalMcp,
  personalToConfig,
  rawShared,
  readStoredServer,
  readStoredServers,
  resolveConfig,
  sanitizePairs,
  secretsPartage,
  secretsPerso,
  SERVER_TYPES,
  sharedId,
  signalBorne,
  STDIO_REFUSE,
  StdioRefused,
  updateShared,
  UrlNotAllowed,
} from "@elpis/mcp";
import type { ChampsPartage, ClientMcp, EtatSecrets, McpConfig } from "@elpis/mcp";
import type { FastifyRequest } from "fastify";

import { requestAccountId } from "../../accounts/routes";
import { auditerRequete, requestActor } from "../../audit-log/auditer";
import type { CoreModule } from "../../core-module";
import { t } from "../../language";
import { routesOf } from "../../routes";
import type { Famille } from "../../routes";
import { refusMcpEnHttp } from "../../secrets";
import { failurePlace, friendlyMcpError, maskAddress, resolveMcpClient, urlWithoutSecrets } from "./clients";

/** Time given to one connection of a test; the tests change it. */
export const libraryTest = { timeoutMs: 20_000 };

const isAdministrator = async (base: Base, uid: number): Promise<boolean> =>
  (await ligneUtilisateur(base, uid))?.is_admin === 1;

// ── Library ─────────────────────────────────────────────────────────────────

/** Body checked and normalised; stdio refused when it is written (the core starts no command). */
export function sharedFields(data: CorpsServeurPartage): ChampsPartage {
  const name = safeSlice((data.name ?? "").trim(), 0, 120);
  const type = (data.type || "sse").trim().toLowerCase();
  if (!(SERVER_TYPES as readonly string[]).includes(type))
    throw new HttpError(400, "type must be 'sse' or 'http'");
  if (type === "stdio") throw new HttpError(400, STDIO_REFUSE);
  const url = safeSlice((data.url ?? "").trim(), 0, 2000);
  const command = safeSlice((data.command ?? "").trim(), 0, 2000);
  if ((HTTP_TYPES as readonly string[]).includes(type) && !url)
    throw new HttpError(400, "URL required for an SSE/HTTP server");
  const mode = (data.auth_mode ?? "").trim().toLowerCase();
  if (!(AUTH_MODES as readonly string[]).includes(mode))
    throw new HttpError(400, "auth_mode must be '', 'basic', 'bearer', 'raw' or 'header'");
  let user = safeSlice((data.auth_user ?? "").trim(), 0, 200);
  if (mode === "header") {
    user = user || DEFAULT_HEADER_NAME;
    if (!headerNameOk(user)) throw new HttpError(400, `Invalid header name: ${user}`);
  }
  try {
    return {
      name,
      type,
      url,
      command,
      auth_mode: mode,
      auth_user: user,
      auth_secret: data.auth_secret ?? "",
      headers: sanitizePairs(data.headers ?? [], "headers", true),
      env: sanitizePairs(data.env ?? [], "env", true),
      enabled: data.enabled ?? true,
    };
  } catch (e) {
    if (e instanceof InvalidPair)
      throw new HttpError(400, `Name refused (reserved or malformed): ${e.message}`);
    throw e;
  }
}

function serverId(req: FastifyRequest): number {
  const { server_id } = parseParams(req, { path: { server_id: textParam() } }).path;
  const id = sharedId(server_id);
  if (id === null) throw new HttpError(400, "Invalid id");
  return id;
}

/** A write the vault refuses, or that a missing former key prevents, as an HTTP error; the rest goes up. */
async function written<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    throw refusMcpEnHttp(e) ?? e;
  }
}

/** Settings of a server as the security log shows them: no secret, neither in the address. */
const LOGGED: Readonly<Record<string, (value: unknown) => unknown>> = {
  name: String,
  url: (url) => urlWithoutSecrets(String(url)),
  type: String,
  auth_mode: String,
  auth_user: String,
  headers: (pairs) => (pairs as { name: string }[]).map((h) => h.name).join(", "),
  enabled: Boolean,
};
/** Tells the security log what a write changed of a server. */
function record(
  req: FastifyRequest,
  action: string,
  id: number,
  before: Dict | null,
  after: Dict,
  secret = false,
): void {
  const changes = Object.entries(LOGGED).flatMap(([key, shown]): SettingChange[] =>
    before !== null && isDeepStrictEqual(before[key], after[key])
      ? []
      : [
          {
            path: `mcp_servers.${id}.${key}`,
            before: before && shown(before[key]),
            after: shown(after[key]),
          },
        ],
  );
  auditerRequete(req, action, { id, name: after["name"], changes, ...(secret && { secret_replaced: true }) });
}

async function list(base: Base, req: FastifyRequest): Promise<Dict> {
  const admin = await isAdministrator(base, requestAccountId(req));
  return { ok: true, servers: await listShared(base, { admin }) };
}

async function publish(base: Base, req: FastifyRequest): Promise<Dict> {
  const fields = sharedFields(parseBody(req, schemaCorpsServeurPartage));
  if (!fields.name) throw new HttpError(400, "Name required");
  const id = await written(() => createShared(base, fields, requestActor(req)));
  await invaliderMcp({ type: "partage", avant: null });
  const server = await getShared(base, id, { admin: true });
  if (server !== null) record(req, "mcp.server.create", id, null, server);
  return { ok: true, server };
}

async function change(base: Base, req: FastifyRequest): Promise<Dict> {
  const id = serverId(req);
  const fields = sharedFields(parseBody(req, schemaCorpsServeurPartage));
  if (!fields.name) throw new HttpError(400, "Name required");
  const [avant, before] = [await resolveConfig(base, id), await getShared(base, id, { admin: true })];
  if (!(await written(() => updateShared(base, id, fields, requestActor(req)))))
    throw new HttpError(404, "Server not found");
  await invaliderMcp({ type: "partage", avant });
  const server = await getShared(base, id, { admin: true });
  if (server !== null) record(req, "mcp.server.update", id, before, server, Boolean(fields.auth_secret));
  return { ok: true, server };
}

async function withdraw(base: Base, req: FastifyRequest): Promise<Dict> {
  const id = serverId(req);
  const [avant, before] = [await resolveConfig(base, id), await getShared(base, id)];
  if (!(await written(() => deleteShared(base, id, requestActor(req)))))
    throw new HttpError(404, "Server not found");
  await invaliderMcp({ type: "partage", avant });
  auditerRequete(req, "mcp.server.delete", { id, name: before?.["name"] });
  return { ok: true };
}

// ── Test of a server ────────────────────────────────────────────────────────

/** The client's "MCP HTTP <url> — …" envelope hides the cause that tells what failed. */
const causeOf = (e: unknown): unknown =>
  e instanceof Error && e.message.startsWith("MCP HTTP ") && e.cause !== undefined ? e.cause : e;

interface Attempt {
  readonly reply: Dict;
  /** What a failure says of the place that was tried. */
  readonly failure?: ReturnType<typeof failurePlace>;
}

/** Throw-away connection outside the pool, list of the tools, 20 s at most; never throws. */
async function attempt(cfg: McpConfig): Promise<Attempt> {
  let client: ClientMcp | null;
  try {
    client = resolveMcpClient(cfg);
  } catch (e) {
    return { reply: { ok: false, error: friendlyMcpError(e) }, failure: "other" };
  }
  if (client === null)
    return { reply: { ok: false, error: t("server:mcp_error.incomplete") }, failure: "other" };
  const limit = signalBorne(undefined, libraryTest.timeoutMs);
  const start = performance.now();
  try {
    await course(client.connecter(limit.signal), limit.signal);
    const tools = await course(client.listerOutils(limit.signal), limit.signal);
    return {
      reply: {
        ok: true,
        tools: tools.map((tool) => (typeof tool["name"] === "string" ? tool["name"] : "?")),
        ms: Number(fixedText(performance.now() - start, 0)),
      },
    };
  } catch (e) {
    if (limit.signal.reason === limit.delai)
      return { reply: { ok: false, error: t("server:mcp_error.test_timeout") }, failure: "silent" };
    const cause = causeOf(e);
    return { reply: { ok: false, error: friendlyMcpError(cause) }, failure: failurePlace(cause) };
  } finally {
    limit.liberer();
    await bestEffort("[mcp] connection test client close failed", () => client.fermer());
  }
}

/** Where a server may be behind an address: at the usual paths when it has none, then as it is typed. */
function placesOf(url: string): Pick<McpConfig, "type" | "url">[] {
  const root = /^https?:\/\/[^/?#]+\/?$/iu.test(url) ? trimEndChars(url, "/") : null;
  return [
    ...(root === null
      ? []
      : [
          { type: "http", url: `${root}/mcp` },
          { type: "sse", url: `${root}/sse` },
        ]),
    { type: "http", url },
    { type: "sse", url },
  ];
}
/** The first place where a server answers, be it to ask for a key; else why the first one failed. */
async function look(cfg: McpConfig): Promise<Dict> {
  let first: Dict | undefined;
  for (const place of placesOf(cfg.url ?? "")) {
    const { reply, failure } = await attempt(marquerConfiance({ ...cfg, ...place }));
    if (failure === undefined || failure === "locked") return { ...reply, ...place };
    first ??= reply;
    if (failure === "silent") break;
  }
  return first ?? { ok: false, error: t("server:mcp_error.incomplete") };
}

/** Header and variable pairs of a personal draft, read as the console writes them for a shared server. */
const DRAFT_PAIRS = schemaCorpsServeurPartage.pick({ headers: true, env: true });

/** Text field of a stored or drafted server; any other value reads as absent. */
function textField(s: Dict, key: string): string {
  const v = Object.hasOwn(s, key) ? s[key] : undefined;
  return typeof v === "string" ? v : "";
}

/** Id of a stored personal server as the interface sends it back: its text, or its number written out. */
function storedId(s: Dict): string | null {
  const id = Object.hasOwn(s, "id") ? s["id"] : undefined;
  if (typeof id === "string") return id;
  return typeof id === "number" ? String(id) : null;
}

/** Normalised type and address or command of a server: a test never sends the secrets kept for it to another target. */
function targetOf(s: Dict): string {
  const typed = (textField(s, "type") || "sse").trim().toLowerCase();
  const type = (SERVER_TYPES as readonly string[]).includes(typed) ? typed : "sse";
  return `${type}\u0000${safeSlice(textField(s, type === "stdio" ? "command" : "url"), 0, 2000)}`;
}

/** Tries a server as it is typed (a secret left empty is the one kept for this target), or one that mcp.json declares. */
async function test(base: Base, req: FastifyRequest): Promise<Dict> {
  const uid = requestAccountId(req);
  const data = parseBody(req, schemaCorpsTestMcp);
  const admin = await isAdministrator(base, uid);
  const id = sharedId(data.id);
  const shared = id !== null || data.shared === true;
  if (!admin && (shared || data.manifest !== undefined)) throw new HttpError(403, "Admin required");
  if (data.manifest !== undefined) {
    const entry = loadManifest().get(data.manifest);
    if (entry === null) throw new HttpError(404, "Server not found");
    return (await attempt(entry.clientCfg())).reply;
  }

  let kept: Dict | null;
  let draft: Dict;
  let secrets: EtatSecrets = etatSansSecret();
  if (shared) {
    draft = { ...sharedFields(parseInput("body", schemaCorpsServeurPartage, data)), id: "t" };
    kept = id === null ? null : await rawShared(base, id);
    if (kept !== null && targetOf(kept) !== targetOf(draft)) kept = null;
    if (kept !== null) secrets = await secretsPartage(base, kept);
  } else {
    const servers = (await readUserSettings(base, uid)).mcp_servers;
    draft = { ...data, id: "t" };
    kept =
      (Array.isArray(servers) ? servers : [])
        .filter(estDict)
        .find((s) => storedId(s) === (data.id ?? "") && targetOf(s) === targetOf(draft)) ?? null;
    if (kept !== null) {
      const stored = readStoredServer(kept);
      secrets =
        stored === null
          ? { valeur: { auth: "", headers: [], env: [] }, erreur: "undecryptable" }
          : await secretsPerso(base, uid, stored);
    }
    if ((data.type ?? "").trim().toLowerCase() === "stdio") throw new HttpError(400, STDIO_REFUSE);
    parseInput("body", DRAFT_PAIRS, data);
  }
  const former = readStoredServers(
    kept !== null && Object.keys(kept).length > 0 ? [{ ...kept, id: "t" }] : [],
  );
  let merged: Awaited<ReturnType<typeof mergePersonalMcp>>;
  try {
    merged = await mergePersonalMcp(former, [draft], {
      confiance: admin,
      secrets: new Map([["t", secrets]]),
    });
  } catch (e) {
    if (e instanceof StdioRefused) throw new HttpError(400, e.message);
    if (e instanceof UrlNotAllowed) throw new HttpError(403, e.message);
    throw e;
  }
  const [server] = merged;
  if (server === undefined) throw new HttpError(400, "Empty configuration");
  if (server.valeur === null) return { ok: false, error: t("server:mcp_error.secret_unusable") };
  const stored = readStoredServer(server.entree);
  const cfg =
    stored === null ? {} : await personalToConfig(stored, { confiance: admin, secrets: server.valeur });
  const reply = shared && data.detect ? await look(cfg) : (await attempt(cfg)).reply;
  if (shared && typeof reply["error"] === "string")
    reply["error"] = maskAddress(reply["error"], draft["url"]);
  return reply;
}

const session = routesOf(["main", "admin"], "session");
const administrator = routesOf(["main", "admin"], "admin");

export const module: CoreModule = {
  name: "mcp-library",
  routes: ({ base }): Famille => ({
    nom: "mcp-library",
    routes: [
      session("GET", "/api/mcp/shared-servers", (req) => list(base, req)),
      administrator("POST", "/api/mcp/shared-servers", (req) => publish(base, req)),
      administrator("PUT", "/api/mcp/shared-servers/:server_id", (req) => change(base, req)),
      administrator("DELETE", "/api/mcp/shared-servers/:server_id", (req) => withdraw(base, req)),
      session("POST", "/api/mcp/test", (req) => test(base, req)),
    ],
  }),
};
