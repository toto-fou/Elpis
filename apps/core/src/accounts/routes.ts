// SPDX-License-Identifier: MIT
/** apps/core/src/accounts/routes.ts — connexion, session, mot de passe, liste des comptes, réglages, avatars et aide (accounts/routes_auth.py, routes_settings.py). */
import { closeSync, fstatSync, mkdirSync, readSync, unlinkSync } from "node:fs";
import { open as ouvrirFichier, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as attendre } from "node:timers/promises";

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
import { config } from "@elpis/config";
import type { Base } from "@elpis/db";
import {
  auditEvent,
  auditLogin,
  cleAuditCourante,
  compareDigest,
  completerCoutRefus,
  empreinteIdentifiant,
  ouvrirDossierSous,
  ouvrirFeuille,
  texteBorne,
  tokenUrlsafe,
  viaFd,
} from "@elpis/security";
import type { FastifyReply, FastifyRequest } from "fastify";

import {
  enteteSuppressionCookie,
  extensionImage,
  netlocServeur,
  rejeterInterSite,
  validerMotDePasse,
} from "./aides";
import { reportRevocationFailure, revokeAccountAccess } from "./access-revocation";
import { DebitConnexion } from "./debit-connexion";
import { uidDeSession } from "./http-routes";
import { ConnexionRefusee, etablirConnexion } from "./ouverture";
import { ecrireReglages, lireReglages } from "./reglages";
import { lireReglagesAuth } from "../identity/reglages";
import { auditerRefus, auditerRequete } from "../audit-log/auditer";
import { typeStatique } from "../web/statiques";
import type { Journal } from "../journal";
import type { ModeApp } from "../mode";
import { reglagesAgents } from "../tools/builtin/task/reglages";
import { agentTemplates } from "../tools/builtin/task/roster";
import type { Famille } from "../routes";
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

export interface DependancesComptes {
  readonly auth: DependancesAuth & DependancesJetons;
  readonly racine: string;
  readonly mandataires: readonly Reseau[];
  readonly journal: Journal;
  readonly logMetric?: (nom: string, valeur: number, etiquettes: Record<string, unknown>) => void;
  readonly demarrerHistoriqueFichiers?: (uid: number) => Promise<void>;
  readonly libellesCategories?: () => Readonly<Record<string, string>>;
  /** Process servi (`APP_MODE`) : la console n'écrit que l'apparence. */
  readonly mode: ModeApp;
  /** Fin de session chez le fournisseur OIDC qui a ouvert ce `_sid` : adresse de déconnexion, ou `null` ; sans appel sortant. */
  readonly finDeSessionSso?: (sid: string) => Promise<string | null>;
}

const SANS_CACHE = { "cache-control": "no-cache" };
const ROLES: Readonly<Record<number, string>> = { 0: "user", 1: "admin", 2: "moderator" };
/** Corps de `login-lite` : identifiant et mot de passe, lus avant toute session (Python sans limite). */
const CORPS_CONNEXION_MAX = 64 * 1024;
const REFUS_DEBIT_CONNEXION = "Trop de tentatives de connexion : réessayez dans quelques minutes.";
const REFUS_AVATAR_ASSISTANT =
  "L'avatar de l'assistant est le logo de l'application, réglé par l'administrateur dans la console.";
/** Own password changed while some access of the account could not be cut. */
const PASSWORD_CHANGED_ACCESS_KEPT =
  "Votre mot de passe est changé, mais certains accès n'ont pas pu être coupés : demandez à votre administrateur.";

function maintenant(dep: DependancesComptes): number {
  return dep.auth.maintenant ? dep.auth.maintenant() : Date.now() / 1000;
}

/** Guide servi à la fenêtre d'aide ; s'il manque, la cause va au journal et la fenêtre dit seulement que l'aide est indisponible. */
const GUIDE_UTILISATEUR = "docs/fr/user-guide.md";
/** The user guide is strict UTF-8; a leading BOM is kept as a character of the text. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
/** Clips du guide : le nom seul vient de la requête, sans séparateur ni point hors de l'extension. */
const DOSSIER_CLIPS_AIDE = "docs/media/aide";
const CLIP_AIDE = /^[a-z0-9-]{1,64}\.webm$/;

/** Adresse du client, la même que celle du journal de sécurité (`ipDuClient`). */
function adresseClient(requete: FastifyRequest, dep: DependancesComptes): string {
  return ipDuClient(requete, dep.mandataires);
}

export function utilisateur(requete: FastifyRequest): number {
  const u = requete.utilisateur;
  if (!u) throw new HttpError(401, "not logged in");
  return u.id;
}

let fileAmorcage: Promise<unknown> = Promise.resolve();

/** `_bootstrap_admin_lock` : les créations du premier compte passent une à une. */
function sousVerrouAmorcage<T>(fn: () => Promise<T>): Promise<T> {
  const r = fileAmorcage.then(fn);
  fileAmorcage = r.then(
    () => undefined,
    (e: unknown) => warnThrottled("[bootstrap] creation failed (reported to its caller)", e),
  );
  return r;
}

/** `_bootstrap_secret` : mot de passe initial lu, ou créé une seule fois (0600, exclusif) et signalé dans le journal. */
async function secretAmorcage(fichier: string, journal: Journal): Promise<string> {
  const lu = await readFile(fichier, "utf8").catch((e: unknown) => {
    if (isErrno(e, "ENOENT")) return null;
    throw e;
  });
  if (lu !== null) return lu.trim();
  const jeton = tokenUrlsafe(18);
  try {
    await mkdir(dirname(fichier), { recursive: true });
    await writeFile(fichier, `${jeton}\n`, { flag: "wx", mode: 0o600 });
    journal.warn(
      `[bootstrap] Instance sans compte : premier login « admin » avec le mot de passe initial de ${fichier} (ou n'importe quel mot de passe depuis la machine elle-même).`,
    );
  } catch (e) {
    if ((e as { code?: unknown }).code === "EEXIST") return (await readFile(fichier, "utf8")).trim();
    warnThrottled("[bootstrap] initial password file not written, refusing", e);
    return "";
  }
  return jeton;
}

/** `_bootstrap_mode` : « local » depuis la machine elle-même, « file » avec le mot de passe initial, sinon refus. */
async function modeAmorcage(
  requete: FastifyRequest,
  motDePasse: string,
  dep: DependancesComptes,
): Promise<"local" | "file" | null> {
  if (estLocalDirect(requete.socket.remoteAddress, requete.headers)) return "local";
  const attendu = await secretAmorcage(join(dep.racine, "user_db", ".bootstrap_admin"), dep.journal);
  return attendu && compareDigest(Buffer.from(motDePasse, "utf8"), Buffer.from(attendu, "utf8"))
    ? "file"
    : null;
}

/** Dossier des avatars ouvert sans suivre de lien (`creer` : le crée) ; à refermer par l'appelant. */
function ouvrirDossierAvatars(dep: DependancesComptes, creer = false): number {
  const base = join(dep.racine, "user_db");
  if (creer) mkdirSync(base, { recursive: true });
  return ouvrirDossierSous(base, "avatars", { creer });
}

/** Entrée du dossier des avatars retirée par son descripteur (un lien l'est lui-même, jamais sa cible) ; un échec est ignoré. */
function delier(dfd: number, nom: string): void {
  bestEffort(
    "[accounts] avatar unlink",
    () => unlinkSync(viaFd(dfd, nom)),
    (e) => isErrno(e, "ENOENT"),
  );
}

/** `_safe_unlink_in_avatar_dir` : supprime un avatar du dossier des avatars, jamais au-dehors ; un échec est ignoré. */
function supprimerAvatar(dep: DependancesComptes, nom: unknown): void {
  if (!nom || typeof nom !== "string" || nom !== basename(nom)) return;
  const dfd = bestEffort(
    "[accounts] avatar folder open",
    () => ouvrirDossierAvatars(dep),
    (e) => isErrno(e, "ENOENT"),
  );
  if (dfd === undefined) return;
  delier(dfd, nom);
  closeSync(dfd);
}

async function sansEchec(action: () => Promise<unknown> | undefined): Promise<void> {
  await bestEffort("[auth] password rehash after login", async () => action());
}

/** Refus de connexion au journal : compte existant (même casse que `verifyUser`) gardé, inconnu (amorçage refusé compris) réduit à une empreinte salée par la clé d'audit, rien sans clé ; la recherche n'a lieu que sur ce chemin d'échec. */
async function auditerRefusConnexion(
  base: Base,
  e: { username: string; ip: string; userAgent: string | null; raison: string },
): Promise<void> {
  const amorcage = e.raison.startsWith("bootstrap_");
  let ligne: { id: number } | undefined;
  if (!amorcage) {
    try {
      ligne = await base.get<{ id: number }>("SELECT id FROM users WHERE username=?", [e.username]);
    } catch {
      ligne = undefined;
    }
  }
  const inconnu = e.raison === "bootstrap_denied" || (!amorcage && !ligne);
  auditLogin({
    userId: ligne ? Number(ligne.id) : null,
    username: inconnu ? null : e.username,
    ip: e.ip,
    userAgent: e.userAgent,
    success: false,
    reason: inconnu && e.raison === "bad_password" ? "unknown_user" : e.raison,
    ...(inconnu && cleAuditCourante() !== null ? { identifierHash: empreinteIdentifiant(e.username) } : {}),
  });
}

/** Extension d'image tirée des 64 premiers octets du fichier, `null` si la signature n'est pas reconnue. */
async function signatureImage(chemin: string): Promise<string | null> {
  const tete = Buffer.alloc(64);
  const fd = await ouvrirFichier(chemin, "r");
  let lus: number;
  try {
    ({ bytesRead: lus } = await fd.read(tete, 0, 64, 0));
  } finally {
    await fd.close();
  }
  return extensionImage(tete.subarray(0, lus));
}

/** `_read_and_validate_image` : extension tirée des 64 premiers octets ; l'en-tête Content-Type doit être image/*. */
async function imageValide(f: FichierRecu): Promise<string> {
  if (!f.contentType || !f.contentType.startsWith("image/"))
    throw new HttpError(400, "Le fichier doit être une image");
  const ext = await signatureImage(f.chemin);
  if (!ext) throw new HttpError(400, "Fichier image invalide (signature non reconnue).");
  return ext;
}

/** The avatar form: one image file part. */
const avatarForm = z.object({ file: receivedFile });

async function enregistrerAvatar(
  requete: FastifyRequest,
  dep: DependancesComptes,
  prefixe: string,
): Promise<string> {
  const { file } = parseInput("body", avatarForm, { file: (await lireFormulaire(requete)).get("file") });
  const ext = await imageValide(file);
  const nom = `${prefixe}${Math.floor(maintenant(dep))}${ext}`;
  const dfd = ouvrirDossierAvatars(dep, true);
  try {
    delier(dfd, nom);
    await enregistrerBorne(file, viaFd(dfd, nom), config.MAX_AVATAR_BYTES);
  } finally {
    closeSync(dfd);
  }
  return nom;
}

export function creerFamilleComptes(dep: DependancesComptes): Famille {
  const base = dep.auth.base;
  const debitConnexion = new DebitConnexion();
  return {
    nom: "comptes",
    routes: [
      {
        methode: "GET",
        chemin: "/api/me-lite",
        processus: ["main", "admin"],
        acces: "public",
        traiter: async (req, rep) => {
          void rep.headers(SANS_CACHE);
          const uid = uidDeSession((key) => req.session.get(key));
          if (uid === undefined || uid === null) return { logged_in: false };
          try {
            if (!(await validerSession(req.session, uid, dependancesSession(dep.auth))).valide)
              return { logged_in: false };
          } catch (e) {
            warnThrottled("[auth] session status check failed, logged out", e);
            return { logged_in: false };
          }
          const ligne = await ligneUtilisateur(base, uid);
          if (!ligne) return { logged_in: false };
          if (mustChangePassword(ligne.must_change_pwd))
            return { logged_in: false, must_change_password: true, id: ligne.id, username: ligne.username };
          return {
            logged_in: true,
            id: ligne.id,
            username: ligne.username,
            is_admin: [1, 2].includes(Number(ligne.is_admin)),
            role: ROLES[Number(ligne.is_admin)] ?? "user",
            avatar: ligne.avatar ?? null,
            // Champ présent seulement pour un compte sans mot de passe local : la réponse d'un compte local ne change pas.
            ...(aMotDePasseLocal(ligne) ? {} : { password_managed: true }),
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
            await exigerUtilisateur(req, dep.auth);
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
        corps: { limite: CORPS_CONNEXION_MAX },
        traiter: async (req) => {
          const body = parseBody(req, schemaCorpsConnexion);
          const username = body.username.trim();
          const secret = body.password;
          if (!username || secret === "") throw new HttpError(400, "username/password required");
          const ip = adresseClient(req, dep);
          const ua = entete(req, "user-agent") ?? null;
          const arrivee = maintenant(dep);
          const attente = debitConnexion.attenteS(username, ip, arrivee);
          if (attente > 0)
            throw new HttpError(429, REFUS_DEBIT_CONNEXION, { "Retry-After": String(Math.ceil(attente)) });
          const essai = debitConnexion.prendre(username, ip, arrivee);
          const plancher = async (): Promise<void> => {
            if (essai.delaiMs > 0) await attendre(essai.delaiMs);
          };
          let uid: number | null;
          let verifieParMotDePasse: number | null;
          try {
            const compte =
              lireReglagesAuth().local.mode === "admins" ? await getUser(base, username) : undefined;
            const refuseParMode = compte !== undefined && Number(compte.is_admin) !== 1;
            if (refuseParMode) {
              await completerCoutRefus(secret, null);
              await auditerRefusConnexion(base, { username, ip, userAgent: ua, raison: "local_disabled" });
            }
            uid = refuseParMode ? null : await verifyUser(base, username, secret);
            verifieParMotDePasse = uid;
            if (uid === null && !refuseParMode) {
              uid = await sousVerrouAmorcage(async () => {
                const comptes = await getAllUsers(base);
                const amorcage = comptes.length === 0 && username.toLowerCase() === "admin";
                const mode = amorcage ? await modeAmorcage(req, secret, dep) : null;
                if (amorcage && mode) {
                  const cree = await createUser(base, username, secret, {
                    isAdmin: 1,
                    mustChangePwd: mode === "file" ? 1 : 0,
                  });
                  await rm(join(dep.racine, "user_db", ".bootstrap_admin"), { force: true });
                  auditEvent({
                    userId: cree,
                    username,
                    action: "auth.bootstrap",
                    ip,
                    details: { mode, target_user_id: cree, must_change: mode === "file" },
                  });
                  return cree;
                }
                const raison = amorcage
                  ? "bootstrap_locked"
                  : comptes.length === 0 && username.toLowerCase() !== "admin"
                    ? "bootstrap_denied"
                    : "bad_password";
                await auditerRefusConnexion(base, { username, ip, userAgent: ua, raison });
                return null;
              });
            }
          } catch (e) {
            debitConnexion.annulation(essai, maintenant(dep));
            throw e;
          }
          if (uid !== null && lireReglagesAuth().local.mode === "admins") {
            const verifie = await ligneUtilisateur(base, uid);
            if (Number(verifie?.is_admin) !== 1) {
              await auditerRefusConnexion(base, { username, ip, userAgent: ua, raison: "local_disabled" });
              uid = null;
            }
          }
          if (uid === null) {
            if (essai.epuise)
              await auditerRefusConnexion(base, { username, ip, userAgent: ua, raison: "rate_limited" });
            await plancher();
            throw new HttpError(401, "invalid credentials");
          }
          const ligne = await ligneUtilisateur(base, uid);
          try {
            await etablirConnexion(
              {
                base,
                maintenant: () => maintenant(dep),
                dureeMax: () => dureeMaxSession(dep.auth.config()),
                demarrerHistoriqueFichiers: dep.demarrerHistoriqueFichiers,
                logMetric: dep.logMetric,
              },
              { session: req.session, uid, username, methode: "password", ip, userAgent: ua },
            );
          } catch (e) {
            if (e instanceof ConnexionRefusee) await plancher();
            else {
              dep.journal.error(
                { err: e },
                "[auth] ouverture de session échouée après une vérification réussie",
              );
              auditLogin({
                userId: uid,
                username,
                ip,
                userAgent: ua,
                success: false,
                reason: "session_open_failed",
                loginMethod: "password",
              });
              await plancher();
              throw new HttpError(401, "invalid credentials");
            }
            throw e;
          }
          if (verifieParMotDePasse !== null) {
            const verifie = verifieParMotDePasse;
            await sansEchec(() => rehacherSiAncien(base, verifie, secret));
          }
          debitConnexion.reussite(essai, maintenant(dep));
          return {
            ok: true,
            is_admin: ligne ? [1, 2].includes(Number(ligne.is_admin)) : false,
            must_change_password: mustChangePassword(ligne?.must_change_pwd),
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
          const uid = uidDeSession((key) => req.session.get(key)) ?? null;
          const ua = entete(req, "user-agent") ?? null;
          try {
            const sid = req.session.get("_sid");
            if (typeof sid === "string" && sid !== "") {
              const exp = req.session.get("_exp");
              await revoquerSid(base, sid, uid, maintenant(dep), typeof exp === "number" ? exp : 0);
            }
          } catch (e) {
            dep.journal.warn({ err: e }, "[auth] révocation de session au logout échouée");
          }
          let logoutUrl: string | null = null;
          try {
            const sid = req.session.get("_sid");
            if (typeof sid === "string" && sid !== "" && dep.finDeSessionSso !== undefined)
              logoutUrl = await dep.finDeSessionSso(sid);
          } catch (e) {
            dep.journal.warn({ err: e }, "[auth] fin de session SSO au logout échouée");
          }
          req.session.vider();
          if (uid !== null) {
            const nom =
              (await bestEffort("[auth] logout audit username lookup", () => getUsernameById(base, uid))) ??
              null;
            auditerRequete(
              req,
              "auth.logout",
              { user_agent: texteBorne(ua ?? "", 200) },
              { userId: uid, username: nom },
            );
          }
          void rep.header("set-cookie", enteteSuppressionCookie(dep.auth.attributsCookie(), maintenant(dep)));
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
          const uid = utilisateur(req);
          rejeterInterSite((nom) => entete(req, nom), netlocServeur(req));
          const body = parseBody(req, schemaCorpsChangementMotDePasse);
          const motDePasse = body.new_password;
          const ancien = body.old_password ?? "";
          if (motDePasse === "") throw new HttpError(400, "Mot de passe requis");
          const moi = await ligneUtilisateur(base, uid);
          if (!moi) throw new HttpError(404, "Utilisateur non trouvé");
          const refuser = (reason: string, e: HttpError): never => {
            auditerRefus(req, "auth.password.change.denied", { reason });
            throw e;
          };
          const refusGere = (): never =>
            refuser(
              "no_local_password",
              new HttpError(403, "Votre mot de passe est géré par votre organisation."),
            );
          if (!aMotDePasseLocal(moi)) refusGere();
          if (ancien === "") {
            if (!mustChangePassword(moi.must_change_pwd))
              refuser("missing_old_password", new HttpError(400, "Ancien mot de passe requis"));
          } else if ((await verifyUser(base, String(moi.username), ancien)) === null) {
            refuser("bad_old_password", new HttpError(400, "Ancien mot de passe incorrect"));
          }
          try {
            validerMotDePasse(motDePasse, dep.auth.config());
          } catch (e) {
            if (e instanceof HttpError) refuser("policy", e);
            throw e;
          }
          try {
            await resetUserPassword(base, uid, motDePasse);
          } catch (e) {
            if (e instanceof ErreurSansMotDePasseLocal) refusGere();
            throw e;
          }
          const t = maintenant(dep);
          await leverMinSession(base, uid, t);
          renouvelerSession(req.session, t);
          const cut = await revokeAccountAccess(dep.auth, uid);
          await base.run("UPDATE users SET must_change_pwd=0 WHERE id=?", [uid]);
          auditerRequete(req, "auth.password.change", {});
          if (!cut.revoked) {
            reportRevocationFailure(req, dep.journal, "password_change", cut.failure);
            throw new HttpError(503, PASSWORD_CHANGED_ACCESS_KEPT);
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
          const uid = utilisateur(req);
          const moi = await ligneUtilisateur(base, uid);
          const admin = Number(moi?.is_admin) === 1;
          const libelles = new Map(lireReglagesAuth().providers.map((f) => [f.id, f.label]));
          return {
            users: await getUsersLite(base, uid, !admin, (id) => libelles.get(id) ?? null),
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
          const uid = utilisateur(req);
          const nom = await enregistrerAvatar(req, dep, `${uid}_`);
          try {
            const precedent = (await ligneUtilisateur(base, uid))?.avatar;
            if (precedent && precedent !== nom) supprimerAvatar(dep, precedent);
          } catch (e) {
            dep.journal.warn(
              { err: e },
              `[avatar] suppression de l'ancien avatar échouée (uid=${uid}) — fichier orphelin dans AVATAR_DIR`,
            );
          }
          await updateUserAvatar(base, uid, nom);
          return { ok: true, avatar: nom };
        },
      },
      {
        methode: "DELETE",
        chemin: "/api/settings/avatar",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req) => {
          const uid = utilisateur(req);
          try {
            const actuel = (await ligneUtilisateur(base, uid))?.avatar;
            if (actuel) supprimerAvatar(dep, actuel);
          } catch (e) {
            dep.journal.warn(
              { err: e },
              `[avatar] suppression du fichier avatar échouée (uid=${uid}) — fichier orphelin dans AVATAR_DIR`,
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
        // Écart voulu au Python : route gardée (inventaire, contrats) mais refusée pour tous ; fichiers déjà déposés conservés.
        traiter: () => {
          throw new HttpError(403, REFUS_AVATAR_ASSISTANT);
        },
      },
      {
        methode: "GET",
        chemin: "/api/settings/agent-templates",
        processus: ["main"],
        acces: "session",
        traiter: async (req) => {
          utilisateur(req);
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
          const document = await lireReglages(base, utilisateur(req), dep.journal, dep.mode);
          void rep.headers(SANS_CACHE);
          return document;
        },
      },
      {
        methode: "PUT",
        chemin: "/api/settings",
        processus: ["main", "admin"],
        acces: "session",
        traiter: async (req) => {
          await ecrireReglages(
            base,
            utilisateur(req),
            parseBody(req, schemaCorpsReglages),
            dep.mode,
            dep.journal,
            {
              userId: req.utilisateur?.id ?? null,
              username: req.utilisateur?.username ?? null,
              ip: adresseClient(req, dep),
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
          const nom = (req.params as { filename: string }).filename;
          if (!nom || nom.includes("/")) throw new HttpError(404, "Not Found");
          if (["..", "\\", "\x00"].some((c) => nom.includes(c))) throw new HttpError(400, "Invalid filename");
          let dfd = -1;
          let fd = -1;
          let ext: string | null;
          try {
            dfd = ouvrirDossierAvatars(dep);
            fd = ouvrirFeuille(dfd, nom);
            const tete = Buffer.alloc(64);
            ext =
              fstatSync(fd).size > config.MAX_AVATAR_BYTES
                ? null
                : extensionImage(tete.subarray(0, readSync(fd, tete, 0, 64, 0)));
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
            // Seule une image reconnue à sa signature est servie, sous son type à elle et en bac à sable ; le même inode, rouvert par le descripteur.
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
      {
        methode: "GET",
        chemin: "/api/help/readme",
        processus: ["main"],
        acces: "session",
        traiter: async () => {
          try {
            return { content: STRICT_UTF8.decode(await readFile(join(dep.racine, GUIDE_UTILISATEUR))) };
          } catch (e) {
            dep.journal.warn({ err: e }, `[aide] ${GUIDE_UTILISATEUR} illisible`);
            throw new HttpError(503, "Aide indisponible");
          }
        },
      },
      {
        methode: "GET",
        chemin: "/api/help/media/:nom",
        processus: ["main"],
        acces: "session",
        traiter: async (req, rep: FastifyReply) => {
          const nom = (req.params as { nom: string }).nom;
          if (!CLIP_AIDE.test(nom)) throw new HttpError(404, "Not Found");
          const cible = join(dep.racine, DOSSIER_CLIPS_AIDE, nom);
          const infos = await stat(cible, { bigint: true }).catch((e: unknown) => {
            if (isErrno(e, "ENOENT") || isErrno(e, "ENOTDIR")) return null;
            throw e;
          });
          if (!infos?.isFile()) throw new HttpError(404, "Not Found");
          // Revalidé à chaque lecture (un 304 sans corps) : un clip remplacé par une mise à jour se voit tout de suite.
          const entetes = {
            "cache-control": "private, no-cache",
            etag: entetesStat(infos.mtimeNs, infos.size).etag,
          };
          if (req.headers["if-none-match"] === entetes.etag) return rep.code(304).headers(entetes).send();
          return reponseFichier(req, rep, cible, { mediaType: "video/webm", headers: entetes });
        },
      },
    ],
  };
}

const ACCOUNTS = memoKey<DependancesComptes>("accounts-dependencies");

/** Dependencies shared by the account, token, identity and SSO families (one instance per composition). */
export function accountsDeps(ctx: CoreContext): DependancesComptes {
  return ctx.memo(ACCOUNTS, () => {
    const relayJournal = ctx.journal.child({ domaine: "sandbox-relay" });
    return {
      auth: ctx.auth,
      racine: ctx.root,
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
    creerFamilleComptes({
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
