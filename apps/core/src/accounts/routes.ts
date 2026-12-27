// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/routes.ts — login, session, password, account list, settings, avatars and help. */
import { closeSync, fstatSync, mkdirSync, readSync, unlinkSync } from "node:fs";
import { open as openFile, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  createUser,
  dependancesSession,
  estLocalDirect,
  exigerUtilisateur,
  getAllUsers,
  getUser,
  getUserGroups,
  getUsernameById,
  getUsersLite,
  mustChangePassword,
  ipDuClient,
  dureeMaxSession,
  leverMinSession,
  ligneUtilisateur,
  rehacherSiAncien,
  renouvelerSession,
  resetUserPassword,
  aMotDePasseLocal,
  cleAdresse,
  ErreurSansMotDePasseLocal,
  revoquerSid,
  updateUserAvatar,
  validerSession,
  verifyUser,
  mandatairesDuJournal,
} from "@elpis/auth";
import type { DependancesAuth, DependancesJetons, Reseau } from "@elpis/auth";
import { bestEffort, HttpError, isErrno, warnThrottled } from "@elpis/common";
import { schemaCorpsChangementMotDePasse, schemaCorpsConnexion, schemaCorpsReglages } from "@elpis/contracts";
import { config, inUserDb } from "@elpis/config";
import type { Base } from "@elpis/db";
import { isLanguageCode, REFERENCE_LANGUAGE } from "@elpis/i18n";
import {
  auditEvent,
  auditLogin,
  currentAuditKey,
  compareDigest,
  completerCoutRefus,
  identifierFingerprint,
  openFolderUnder,
  openLeaf,
  boundedText,
  tokenUrlsafe,
  viaFd,
} from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import { currentLanguage, t } from "../language";
import {
  enteteSuppressionCookie,
  extensionImage,
  netlocServeur,
  rejeterInterSite,
  validerMotDePasse,
} from "./aides";
import { reportRevocationFailure, revokeAccountAccess } from "./access-revocation";
import { DebitConnexion } from "./debit-connexion";
import { sessionAccountId } from "./http-routes";
import { ConnexionRefusee, etablirConnexion } from "./ouverture";
import { ecrireReglages, lireReglages } from "../settings/document";
import { lireReglagesAuth } from "../identity/reglages";
import { auditerRefus, auditerRequete } from "../audit-log/auditer";
import { typeStatique } from "../web/statiques";
import type { Journal } from "../journal";
import type { ModeApp } from "../mode";
import { reglagesAgents } from "../tools/builtin/task/reglages";
import { agentTemplates } from "../tools/builtin/task/roster";
import type { DefinitionRoute, Famille } from "../routes";
import {
  enregistrerBorne,
  entete,
  entetesStat,
  lireFormulaire,
  parseBody,
  parseInput,
  receivedFile,
  reponseFichier,
} from "@elpis/http";
import { z } from "zod";
import type { FichierRecu } from "@elpis/http";
import { memoKey } from "../core-module";
import type { CoreContext, CoreModule } from "../core-module";
import { oidcConfigurations } from "../identity/oidc/configuration";
import { getCategories } from "../tools/categories";
import { ouvrirSessionHistorique } from "../relay/services";
import { adresseDeFinDeSession } from "../identity/oidc/deconnexion";

export interface AccountsDeps {
  readonly auth: DependancesAuth & DependancesJetons;
  readonly mandataires: readonly Reseau[];
  readonly journal: Journal;
  readonly logMetric?: (name: string, valeur: number, etiquettes: Record<string, unknown>) => void;
  readonly demarrerHistoriqueFichiers?: (uid: number) => Promise<void>;
  readonly libellesCategories?: () => Readonly<Record<string, string>>;
  /** Process served (`APP_MODE`): the console only writes the appearance. */
  readonly mode: ModeApp;
  /** End of session at the OIDC provider that opened this `_sid`: logout address or `null`, without an outgoing call. */
  readonly finDeSessionSso?: (sid: string) => Promise<string | null>;
}

const NO_CACHE = { "cache-control": "no-cache" };
const ROLES: Readonly<Record<number, string>> = { 0: "user", 1: "admin", 2: "moderator" };
/** Body of `login-lite`: identifier and password, read before any session (no size limit). */
const MAX_LOGIN_BODY = 64 * 1024;
const MAX_SETTINGS_BODY = 2 * 1024 * 1024;
const ASSISTANT_AVATAR_REFUSAL =
  "The assistant's avatar is the application's logo, set by the administrator in the console.";

function now(deps: AccountsDeps): number {
  return deps.auth.maintenant ? deps.auth.maintenant() : Date.now() / 1000;
}

/** The user guide is strict UTF-8; a leading BOM is kept as a character of the text. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** Guide clips, one folder per language: only the name comes from the request as it is, without separator or dot outside the extension. */
const HELP_CLIPS_DIR = "docs/media/help";
const HELP_CLIP = /^[a-z0-9-]{1,64}\.webm$/;

/** Guide of the help in the language of the request: `docs/<code>/<file>`, else the English one. */
async function guide(file: string): Promise<string> {
  const lang = currentLanguage();
  const read = async (...path: string[]): Promise<string> =>
    STRICT_UTF8.decode(await readFile(join(config.PROJECT_ROOT, "docs", ...path)));
  if (lang !== REFERENCE_LANGUAGE)
    try {
      return await read(lang, file);
    } catch (e) {
      if (!isErrno(e, "ENOENT")) throw e;
    }
  return read(file);
}

/** Client address, the same as in the security log (`ipDuClient`). */
function clientAddress(request: FastifyRequest, deps: AccountsDeps): string {
  return ipDuClient(request, deps.mandataires);
}

export function requestAccountId(request: FastifyRequest): number {
  const u = request.utilisateur;
  if (!u) throw new HttpError(401, "not logged in");
  return u.id;
}

let bootstrapQueue: Promise<unknown> = Promise.resolve();

/** Creations of the first account go one at a time. */
function underBootstrapLock<T>(fn: () => Promise<T>): Promise<T> {
  const r = bootstrapQueue.then(fn);
  bootstrapQueue = r.then(
    () => undefined,
    (e: unknown) => warnThrottled("[bootstrap] creation failed (reported to its caller)", e),
  );
  return r;
}

/** Initial password read, or created only once (0600, exclusive) and reported in the log. */
async function bootstrapSecret(file: string, log: Journal): Promise<string> {
  const stored = await readFile(file, "utf8").catch((e: unknown) => {
    if (isErrno(e, "ENOENT")) return null;
    throw e;
  });
  if (stored !== null) return stored.trim();
  const token = tokenUrlsafe(18);
  try {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${token}\n`, { flag: "wx", mode: 0o600 });
    log.warn(
      '[bootstrap] Instance without an account: first login "admin" with the initial password of ' +
        `${file} (or any password from the machine itself).`,
    );
  } catch (e) {
    if ((e as { code?: unknown }).code === "EEXIST") return (await readFile(file, "utf8")).trim();
    warnThrottled("[bootstrap] initial password file not written, refusing", e);
    return "";
  }
  return token;
}

/** "local" from the machine itself, "file" with the initial password, refusal otherwise. */
async function bootstrapMode(
  request: FastifyRequest,
  password: string,
  deps: AccountsDeps,
): Promise<"local" | "file" | null> {
  if (estLocalDirect(request.socket.remoteAddress, request.headers)) return "local";
  const expected = await bootstrapSecret(inUserDb(".bootstrap_admin"), deps.journal);
  return expected && compareDigest(Buffer.from(password, "utf8"), Buffer.from(expected, "utf8"))
    ? "file"
    : null;
}

/** Avatar folder opened without following a link (`create`: creates it); the caller closes it. */
function openAvatarDir(create = false): number {
  const base = inUserDb();
  if (create) mkdirSync(base, { recursive: true });
  return openFolderUnder(base, "avatars", { creer: create });
}

/** Removes an entry of the avatar folder through its descriptor (a link itself, never its target); a failure is ignored. */
function unlinkEntry(dfd: number, name: string): void {
  bestEffort(
    "[accounts] avatar unlink",
    () => unlinkSync(viaFd(dfd, name)),
    (e) => isErrno(e, "ENOENT"),
  );
}

/** Removes an avatar of the avatar folder, never outside it; a failure is ignored. */
function removeAvatar(name: unknown): void {
  if (!name || typeof name !== "string" || name !== basename(name)) return;
  const dfd = bestEffort(
    "[accounts] avatar folder open",
    () => openAvatarDir(),
    (e) => isErrno(e, "ENOENT"),
  );
  if (dfd === undefined) return;
  unlinkEntry(dfd, name);
  closeSync(dfd);
}

async function ignoreFailure(action: () => Promise<unknown> | undefined): Promise<void> {
  await bestEffort("[auth] password rehash after login", async () => action());
}

/** Login refusal in the log: an existing account (case as `verifyUser`) is kept, an unknown one is reduced to a fingerprint salted with the audit key, nothing without a key; looked up on this failure path only. */
async function auditLoginRefusal(
  base: Base,
  e: { username: string; ip: string; userAgent: string | null; raison: string },
): Promise<void> {
  const bootstrap = e.raison.startsWith("bootstrap_");
  let row: { id: number } | undefined;
  if (!bootstrap) {
    try {
      row = await base.get<{ id: number }>("SELECT id FROM users WHERE username=?", [e.username]);
    } catch {
      row = undefined;
    }
  }
  const unknown = e.raison === "bootstrap_denied" || (!bootstrap && !row);
  auditLogin({
    userId: row ? Number(row.id) : null,
    username: unknown ? null : e.username,
    ip: e.ip,
    userAgent: e.userAgent,
    success: false,
    reason: unknown && e.raison === "bad_password" ? "unknown_user" : e.raison,
    ...(unknown && currentAuditKey() !== null ? { identifierHash: identifierFingerprint(e.username) } : {}),
  });
}

/** Image extension taken from the first 64 bytes of the file, `null` if the signature is not recognized. */
async function imageSignature(filePath: string): Promise<string | null> {
  const head = Buffer.alloc(64);
  const fd = await openFile(filePath, "r");
  let bytes: number;
  try {
    ({ bytesRead: bytes } = await fd.read(head, 0, 64, 0));
  } finally {
    await fd.close();
  }
  return extensionImage(head.subarray(0, bytes));
}

/** Extension taken from the first 64 bytes; the Content-Type header must be image/*. */
async function validImage(f: FichierRecu): Promise<string> {
  if (!f.contentType || !f.contentType.startsWith("image/"))
    throw new HttpError(400, "The file must be an image");
  const ext = await imageSignature(f.chemin);
  if (!ext) throw new HttpError(400, "Invalid image file (unknown signature).");
  return ext;
}

/** The avatar form: one image file part. */
const avatarForm = z.object({ file: receivedFile });

async function saveAvatar(request: FastifyRequest, deps: AccountsDeps, prefix: string): Promise<string> {
  const { file } = parseInput("body", avatarForm, { file: (await lireFormulaire(request)).get("file") });
  const ext = await validImage(file);
  const name = `${prefix}${Math.floor(now(deps))}${ext}`;
  const dfd = openAvatarDir(true);
  try {
    unlinkEntry(dfd, name);
    await enregistrerBorne(file, viaFd(dfd, name), config.MAX_AVATAR_BYTES);
  } finally {
    closeSync(dfd);
  }
  return name;
}

export function createAccountFamily(deps: AccountsDeps): Famille {
  const base = deps.auth.base;
  const loginRate = new DebitConnexion();
  /** Counts one password attempt, or refuses it with its waiting time. */
  const takeAttempt = (name: string, address: string, at: number): ReturnType<DebitConnexion["prendre"]> => {
    const wait = loginRate.attenteS(name, address, at);
    if (wait > 0)
      throw new HttpError(429, t("server:sign_in.rate_limited"), { "Retry-After": String(Math.ceil(wait)) });
    return loginRate.prendre(name, address, at);
  };
  /** Route serving a guide; the cause of a failure goes to the log, the help window only says that help is unavailable. */
  const guideRoute = (route: Pick<DefinitionRoute, "chemin" | "processus" | "acces">, file: string) => ({
    ...route,
    methode: "GET" as const,
    traiter: async () => {
      try {
        return { content: await guide(file) };
      } catch (e) {
        deps.journal.warn({ err: e }, `[help] ${file} (${currentLanguage()}) unreadable`);
        throw new HttpError(503, "Help unavailable");
      }
    },
  });
  return {
    nom: "comptes",
    routes: [
      {
        methode: "GET",
        chemin: "/api/me-lite",
        processus: ["main", "admin"],
        acces: "public",
        traiter: async (req, rep) => {
          void rep.headers(NO_CACHE);
          const uid = sessionAccountId((key) => req.session.get(key));
          if (uid === undefined || uid === null) return { logged_in: false };
          try {
            if (!(await validerSession(req.session, uid, dependancesSession(deps.auth))).valide)
              return { logged_in: false };
          } catch (e) {
            warnThrottled("[auth] session status check failed, logged out", e);
            return { logged_in: false };
          }
          const row = await ligneUtilisateur(base, uid);
          if (!row) return { logged_in: false };
          if (mustChangePassword(row.must_change_pwd))
            return { logged_in: false, must_change_password: true, id: row.id, username: row.username };
          return {
            logged_in: true,
            id: row.id,
            username: row.username,
            is_admin: [1, 2].includes(Number(row.is_admin)),
            role: ROLES[Number(row.is_admin)] ?? "user",
            avatar: row.avatar ?? null,
            // Field present only for an account without a local password: the reply of a local account does not change.
            ...(aMotDePasseLocal(row) ? {} : { password_managed: true }),
          };
        },
      },
      {
        methode: "GET",
        chemin: "/api/auth/check",
        processus: ["main"],
        acces: "public",
        traiter: async (req, rep) => {
          try {
            await exigerUtilisateur(req, deps.auth);
          } catch (e) {
            if (e instanceof HttpError && (e.statusCode === 401 || e.statusCode === 403))
              throw new HttpError(401, "not authenticated");
            throw e;
          }
          return rep.code(204).send();
        },
      },
      {
        methode: "POST",
        chemin: "/api/login-lite",
        processus: ["main", "admin"],
        acces: "public",
        corps: { limite: MAX_LOGIN_BODY },
        traiter: async (req) => {
          const body = parseBody(req, schemaCorpsConnexion);
          const username = body.username.trim();
          const secret = body.password;
          if (!username || secret === "") throw new HttpError(400, "username/password required");
          const ip = clientAddress(req, deps);
          const ua = entete(req, "user-agent") ?? null;
          const arrival = now(deps);
          const attempt = takeAttempt(username, cleAdresse(ip), arrival);
          const floor = async (): Promise<void> => {
            if (attempt.delaiMs > 0) await sleep(attempt.delaiMs);
          };
          let uid: number | null;
          let verifiedByPassword: number | null;
          try {
            const account =
              lireReglagesAuth().local.mode === "admins" ? await getUser(base, username) : undefined;
            const refusedByMode = account !== undefined && Number(account.is_admin) !== 1;
            if (refusedByMode) {
              await completerCoutRefus(secret, null);
              await auditLoginRefusal(base, { username, ip, userAgent: ua, raison: "local_disabled" });
            }
            uid = refusedByMode ? null : await verifyUser(base, username, secret);
            verifiedByPassword = uid;
            if (uid === null && !refusedByMode) {
              uid = await underBootstrapLock(async () => {
                const accounts = await getAllUsers(base);
                const bootstrap = accounts.length === 0 && username.toLowerCase() === "admin";
                const mode = bootstrap ? await bootstrapMode(req, secret, deps) : null;
                if (bootstrap && mode) {
                  const created = await createUser(base, username, secret, {
                    isAdmin: 1,
                    mustChangePwd: mode === "file" ? 1 : 0,
                  });
                  await rm(inUserDb(".bootstrap_admin"), { force: true });
                  auditEvent({
                    userId: created,
                    username,
                    action: "auth.bootstrap",
                    ip,
                    details: { mode, target_user_id: created, must_change: mode === "file" },
                  });
                  return created;
                }
                const reason = bootstrap
                  ? "bootstrap_locked"
                  : accounts.length === 0 && username.toLowerCase() !== "admin"
                    ? "bootstrap_denied"
                    : "bad_password";
                await auditLoginRefusal(base, { username, ip, userAgent: ua, raison: reason });
                return null;
              });
            }
          } catch (e) {
            loginRate.annulation(attempt, now(deps));
            throw e;
          }
          if (uid !== null && lireReglagesAuth().local.mode === "admins") {
            const verified = await ligneUtilisateur(base, uid);
            if (Number(verified?.is_admin) !== 1) {
              await auditLoginRefusal(base, { username, ip, userAgent: ua, raison: "local_disabled" });
              uid = null;
            }
          }
          if (uid === null) {
            if (attempt.epuise)
              await auditLoginRefusal(base, { username, ip, userAgent: ua, raison: "rate_limited" });
            await floor();
            throw new HttpError(401, "invalid credentials");
          }
          const row = await ligneUtilisateur(base, uid);
          try {
            await etablirConnexion(
              {
                base,
                maintenant: () => now(deps),
                dureeMax: () => dureeMaxSession(deps.auth.config()),
                demarrerHistoriqueFichiers: deps.demarrerHistoriqueFichiers,
                logMetric: deps.logMetric,
              },
              { session: req.session, uid, username, methode: "password", ip, userAgent: ua },
            );
          } catch (e) {
            if (e instanceof ConnexionRefusee) await floor();
            else {
              deps.journal.error({ err: e }, "[auth] session open failed after a successful check");
              auditLogin({
                userId: uid,
                username,
                ip,
                userAgent: ua,
                success: false,
                reason: "session_open_failed",
                loginMethod: "password",
              });
              await floor();
              throw new HttpError(401, "invalid credentials");
            }
            throw e;
          }
          if (verifiedByPassword !== null) {
            const verified = verifiedByPassword;
            await ignoreFailure(() => rehacherSiAncien(base, verified, secret));
          }
          loginRate.reussite(attempt, now(deps));
          return {
            ok: true,
            is_admin: row ? [1, 2].includes(Number(row.is_admin)) : false,
            must_change_password: mustChangePassword(row?.must_change_pwd),
          };
        },
      },
      {
        methode: "POST",
        chemin: "/api/logout-lite",
        processus: ["main", "admin"],
        acces: "public",
        corps: { limite: 0, avant: () => false },
        traiter: async (req, rep) => {
          const uid = sessionAccountId((key) => req.session.get(key)) ?? null;
          const ua = entete(req, "user-agent") ?? null;
          try {
            const sid = req.session.get("_sid");
            if (typeof sid === "string" && sid !== "") {
              const exp = req.session.get("_exp");
              await revoquerSid(base, sid, uid, now(deps), typeof exp === "number" ? exp : 0);
            }
          } catch (e) {
            deps.journal.warn({ err: e }, "[auth] session revocation at logout failed");
          }
          let logoutUrl: string | null = null;
          try {
            const sid = req.session.get("_sid");
            if (typeof sid === "string" && sid !== "" && deps.finDeSessionSso !== undefined)
              logoutUrl = await deps.finDeSessionSso(sid);
          } catch (e) {
            deps.journal.warn({ err: e }, "[auth] SSO session end at logout failed");
          }
          req.session.vider();
          if (uid !== null) {
            const name =
              (await bestEffort("[auth] logout audit username lookup", () => getUsernameById(base, uid))) ??
              null;
            auditerRequete(
              req,
              "auth.logout",
              { user_agent: boundedText(ua ?? "", 200) },
              { userId: uid, username: name },
            );
          }
          void rep.header("set-cookie", enteteSuppressionCookie(deps.auth.attributsCookie(), now(deps)));
          if (logoutUrl === null) return { ok: true };
          void rep.header("cache-control", "no-store");
          return { ok: true, logout_url: logoutUrl };
        },
      },
      {
        methode: "POST",
        chemin: "/api/users/change-password",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          rejeterInterSite((name) => entete(req, name), netlocServeur(req));
          const body = parseBody(req, schemaCorpsChangementMotDePasse);
          const password = body.new_password;
          const previous = body.old_password ?? "";
          if (password === "") throw new HttpError(400, t("server:password.required"));
          const me = await ligneUtilisateur(base, uid);
          if (!me) throw new HttpError(404, "User not found");
          const refuse = (reason: string, e: HttpError): never => {
            auditerRefus(req, "auth.password.change.denied", { reason });
            throw e;
          };
          const refuseManaged = (): never =>
            refuse("no_local_password", new HttpError(403, t("server:password.managed")));
          if (!aMotDePasseLocal(me)) refuseManaged();
          if (previous === "") {
            if (!mustChangePassword(me.must_change_pwd))
              refuse("missing_old_password", new HttpError(400, t("server:password.old_required")));
          } else {
            const key = `password:${uid}`;
            const attempt = takeAttempt(key, key, now(deps));
            if ((await verifyUser(base, String(me.username), previous)) === null)
              refuse("bad_old_password", new HttpError(400, t("server:password.old_wrong")));
            loginRate.reussite(attempt, now(deps));
          }
          try {
            validerMotDePasse(password, deps.auth.config());
          } catch (e) {
            if (e instanceof HttpError) refuse("policy", e);
            throw e;
          }
          try {
            await resetUserPassword(base, uid, password);
          } catch (e) {
            if (e instanceof ErreurSansMotDePasseLocal) refuseManaged();
            throw e;
          }
          const changedAt = now(deps);
          await leverMinSession(base, uid, changedAt);
          renouvelerSession(req.session, changedAt);
          const cut = await revokeAccountAccess(deps.auth, uid);
          await base.run("UPDATE users SET must_change_pwd=0 WHERE id=?", [uid]);
          auditerRequete(req, "auth.password.change", {});
          if (!cut.revoked) {
            reportRevocationFailure(req, deps.journal, "password_change", cut.failure);
            throw new HttpError(503, t("server:password.changed_access_kept"));
          }
          return { ok: true };
        },
      },
      {
        methode: "GET",
        chemin: "/api/users/lite",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const me = await ligneUtilisateur(base, uid);
          const admin = Number(me?.is_admin) === 1;
          const labels = new Map(lireReglagesAuth().providers.map((f) => [f.id, f.label]));
          return {
            users: await getUsersLite(base, uid, !admin, (id) => labels.get(id) ?? null),
            my_groups: await getUserGroups(base, uid),
          };
        },
      },
      {
        methode: "POST",
        chemin: "/api/settings/avatar",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          const name = await saveAvatar(req, deps, `${uid}_`);
          try {
            const former = (await ligneUtilisateur(base, uid))?.avatar;
            if (former && former !== name) removeAvatar(former);
          } catch (e) {
            deps.journal.warn(
              { err: e },
              `[avatar] deleting the previous avatar failed (uid=${uid}): orphan file in AVATAR_DIR`,
            );
          }
          await updateUserAvatar(base, uid, name);
          return { ok: true, avatar: name };
        },
      },
      {
        methode: "DELETE",
        chemin: "/api/settings/avatar",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req) => {
          const uid = requestAccountId(req);
          try {
            const current = (await ligneUtilisateur(base, uid))?.avatar;
            if (current) removeAvatar(current);
          } catch (e) {
            deps.journal.warn(
              { err: e },
              `[avatar] deleting the avatar file failed (uid=${uid}): orphan file in AVATAR_DIR`,
            );
          }
          await updateUserAvatar(base, uid, null);
          return { ok: true };
        },
      },
      {
        methode: "POST",
        chemin: "/api/settings/assistant-avatar",
        processus: ["main"],
        acces: "session",
        // Deliberate: route kept (inventory, contracts) but refused for everyone; already uploaded files are kept.
        traiter: () => {
          throw new HttpError(403, ASSISTANT_AVATAR_REFUSAL);
        },
      },
      {
        methode: "GET",
        chemin: "/api/settings/agent-templates",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          requestAccountId(req);
          const r = reglagesAgents();
          return {
            templates: await agentTemplates(r),
            read_only_policy: r.read_only,
            thinking_policy: r.thinking,
            user_browser_session_allowed: r.user_browser_session_allowed,
          };
        },
      },
      {
        methode: "GET",
        chemin: "/api/settings",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req, rep) => {
          const settings = await lireReglages(base, requestAccountId(req), deps.journal, deps.mode);
          void rep.headers(NO_CACHE);
          return settings;
        },
      },
      {
        methode: "PUT",
        chemin: "/api/settings",
        processus: ["main", "admin"],
        acces: "session",
        corps: { limite: MAX_SETTINGS_BODY },
        traiter: async (req) => {
          await ecrireReglages(
            base,
            requestAccountId(req),
            parseBody(req, schemaCorpsReglages),
            deps.mode,
            deps.journal,
            {
              userId: req.utilisateur?.id ?? null,
              username: req.utilisateur?.username ?? null,
              ip: clientAddress(req, deps),
            },
          );
          return { ok: true };
        },
      },
      {
        methode: "GET",
        chemin: "/avatars/:filename",
        processus: ["main", "admin"],
        acces: "public",
        traiter: async (req, rep: FastifyReply) => {
          const name = (req.params as { filename: string }).filename;
          if (!name || name.includes("/")) throw new HttpError(404, "Not Found");
          if (["..", "\\", "\x00"].some((c) => name.includes(c)))
            throw new HttpError(400, "Invalid filename");
          let dfd = -1;
          let fd = -1;
          let ext: string | null;
          try {
            dfd = openAvatarDir();
            fd = openLeaf(dfd, name);
            const head = Buffer.alloc(64);
            ext =
              fstatSync(fd).size > config.MAX_AVATAR_BYTES
                ? null
                : extensionImage(head.subarray(0, readSync(fd, head, 0, 64, 0)));
          } catch {
            ext = null;
          } finally {
            if (dfd >= 0) closeSync(dfd);
          }
          if (ext === null) {
            if (fd >= 0) closeSync(fd);
            throw new HttpError(404, "Avatar not found");
          }
          try {
            // Only an image recognized by its signature is served, under its own type and sandboxed; the same inode, reopened through the descriptor.
            return await reponseFichier(req, rep, `/proc/self/fd/${fd}`, {
              mediaType: typeStatique(`avatar${ext}`),
              headers: {
                "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
              },
            });
          } finally {
            closeSync(fd);
          }
        },
      },
      guideRoute({ chemin: "/api/help/readme", processus: ["main"], acces: "session" }, "user-guide.md"),
      guideRoute({ chemin: "/api/admin/help", processus: ["admin"], acces: "staff" }, "admin-guide.md"),
      {
        methode: "GET",
        chemin: "/api/help/media/:lang/:name",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req, rep: FastifyReply) => {
          const { lang, name } = req.params as { lang: string; name: string };
          if (!isLanguageCode(lang) || !HELP_CLIP.test(name)) throw new HttpError(404, "Not Found");
          const target = join(config.PROJECT_ROOT, HELP_CLIPS_DIR, lang, name);
          const info = await stat(target, { bigint: true }).catch((e: unknown) => {
            if (isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR")) return null;
            throw e;
          });
          if (!info?.isFile()) throw new HttpError(404, "Not Found");
          // Revalidated at each read (a 304 without body): a clip replaced by an update shows at once.
          const headers = {
            "cache-control": "private, no-cache",
            etag: entetesStat(info.mtimeNs, info.size).etag,
          };
          if (req.headers["if-none-match"] === headers.etag) return rep.code(304).headers(headers).send();
          return reponseFichier(req, rep, target, { mediaType: "video/webm", headers });
        },
      },
    ],
  };
}

const ACCOUNTS = memoKey<AccountsDeps>("accounts-dependencies");

/** Dependencies shared by the account, token, identity and SSO families (one instance per composition). */
export function accountsDeps(ctx: CoreContext): AccountsDeps {
  return ctx.memo(ACCOUNTS, () => {
    const relayJournal = ctx.journal.child({ domaine: "sandbox-relay" });
    return {
      auth: ctx.auth,
      mandataires: mandatairesDuJournal(),
      journal: ctx.journal.child({ domaine: "comptes" }),
      mode: ctx.mode,
      libellesCategories: () =>
        Object.fromEntries(getCategories(true).map((c) => [c.name, c.label || c.name])),
      demarrerHistoriqueFichiers: async (uid) =>
        void (await ouvrirSessionHistorique(uid, { journal: relayJournal })),
    };
  });
}

export const module: CoreModule = {
  name: "accounts",
  routes: (ctx) =>
    createAccountFamily({
      ...accountsDeps(ctx),
      finDeSessionSso: (sid) =>
        adresseDeFinDeSession(
          {
            base: ctx.base,
            configurations: oidcConfigurations(ctx),
            cookieSecure: () => ctx.auth.attributsCookie().https_only === true,
          },
          sid,
        ),
    }),
};
