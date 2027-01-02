// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/admin/database.ts — console › Database: what holds the data, the move to a PostgreSQL server (its address, its test, a dry run, the copy) and the way back to SQLite. */
import {
  schemaEtatTacheBase,
  schemaReponseBase,
  schemaReponseEnregistrementBase,
  schemaReponseEssaiBase,
} from "@elpis/contracts";
import type { CorpsCibleBase, ReponseBase } from "@elpis/contracts";
import { computed, ref, shallowRef, watch } from "vue";
import type { z } from "zod";

import { formatNumber } from "../../platform/format";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import { asNumber, asObject, asString } from "../../utils/json-read";
import { captureSession } from "../auth/session-guard";
import { declareDraft } from "./drafts";
import { failureText, send, whileBusy } from "./failure";
import { pageReader } from "./load-tracking";
import { probed } from "./state";
import type { BaseAdmin, Probe, Secret } from "./state";
import { says } from "./status";
import type { Status } from "./status";

type Job = z.infer<typeof schemaEtatTacheBase>;
type Reply = z.infer<typeof schemaReponseEssaiBase>;
type Encryption = NonNullable<CorpsCibleBase["tls"]>;
type Server = Omit<CorpsCibleBase, "backend"> & { port: number };

const URL_DATABASE = "/api/admin/database";
const POLL_MS = 1500;
const PORT = 5432;
const ADDRESS =
  /^postgres(?:ql)?:\/\/([^:@/\s]+)(?::([^@\s]*))?@(\[[^\]\s]+\]|[^:/\s]+)(?::(\d{1,5}))?\/([^/?\s]+)(?:\?(\S*))?$/u;
const MODES: readonly Encryption[] = ["off", "require", "verify"];
/** What the `sslmode` of an address asks for. */
const ENCRYPTIONS: Readonly<Record<string, Encryption>> = {
  require: "require",
  "verify-ca": "verify",
  "verify-full": "verify",
};
/** Read as it is typed when it is not percent-encoded. */
function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch (err) {
    log.debug("[database] address not percent-encoded", err);
    return text;
  }
}

/** The server of an address `postgresql://user@server:port/database`, with the password and the `sslmode` it may hold; `null` when it is not one. */
export function serverAt(address: string): Server | null {
  const [, user, password, host = "", port, name = "", options] = ADDRESS.exec(address.trim()) ?? [];
  if (!user) return null;
  const tls = ENCRYPTIONS[new URLSearchParams(options).get("sslmode") ?? ""];
  return {
    host: host.replace(/^\[|\]$/gu, ""),
    port: Number(port ?? PORT),
    name: decoded(name),
    user: decoded(user),
    ...(password ? { password: decoded(password) } : {}),
    ...(tls ? { tls } : {}),
  };
}

/** The same, written without its password. */
export function databaseAddress({
  host,
  port,
  name,
  user,
}: Pick<ReponseBase["saved"], "host" | "port" | "name" | "user">): string {
  const place = host.includes(":") ? `[${host}]` : host;
  const at = !port || port === PORT ? "" : `:${port}`;
  return `postgresql://${encodeURIComponent(user)}@${place}${at}/${encodeURIComponent(name)}`;
}

/** What a move of the data is doing. */
function stepText({ step, subject }: Job): string {
  switch (step) {
    case "waiting":
      return subject === null || subject === undefined
        ? t("admin:data.migrate.step.waiting_unknown")
        : t("admin:data.migrate.step.waiting", { count: Number(subject) });
    case "transfer":
      return t("admin:data.migrate.step.transfer");
    case "copy":
      return t("admin:data.migrate.step.copy", { table: subject ?? "" });
    case "reloading":
      return t("admin:data.migrate.step.reloading");
    default:
      return t("admin:data.migrate.preparing");
  }
}

/** What a dry run would copy. */
function dryRunText(reply: Reply): string {
  const tables = Object.values(asObject(reply["tables"]));
  const rows = tables.reduce<number>((sum, table) => sum + (asNumber(asObject(table)["source"]) || 0), 0);
  const left = Object.keys(asObject(reply["ignored"]));
  const found = [
    t("admin:data.migrate.tables", { count: tables.length, n: formatNumber(tables.length) }),
    t("admin:data.migrate.rows", { count: rows, n: formatNumber(rows) }),
    left.length ? t("admin:database.left_out", { names: left.join(", ") }) : "",
  ];
  return t("admin:database.simulated", { found: found.filter(Boolean).join(", ") });
}

export function createDatabase(b: BaseAdmin) {
  const { ctx, http } = b;
  const dbState = shallowRef<ReponseBase | null>(null);
  const dbForm = ref({ address: "", password: null as string | null, tls: "off" as Encryption });
  const dbProbe = shallowRef<Probe | null>(null);
  /** The server just tried can take the data. */
  const dbReady = ref(false);
  const dbBusy = ref(false);
  const dryRun = shallowRef<Status | null>(null);
  const typed = (): string => JSON.stringify(dbForm.value);
  // What was found holds for the server it was asked to: another one is to be tried before any move.
  watch(
    typed,
    () => {
      dbProbe.value = dryRun.value = null;
      dbReady.value = false;
    },
    { flush: "sync" },
  );
  const job = shallowRef<Job>({ state: "idle" });
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** The server kept for later, as the form writes it. */
  const kept = computed<typeof dbForm.value>(() => {
    const saved = dbState.value?.saved;
    return {
      address: saved?.pending ? databaseAddress(saved) : "",
      password: null,
      tls: MODES.find((mode) => mode === saved?.tls) ?? "off",
    };
  });
  const dbPassword = computed<Secret>(() => ({
    saved: !!dbState.value?.saved.pending && dbState.value.saved.password_present,
    draft: dbForm.value.password,
    lasting: true,
  }));
  const dbMoving = computed(() => job.value.state === "running");
  /** Under way, given up, else what the dry run found. */
  const dbOutcome = computed<Status | null>(() => {
    const { state } = job.value;
    if (state === "running") {
      const [done, total] = (job.value["progress"] as number[] | null | undefined) ?? [];
      return says(
        [stepText(job.value), total ? `${formatNumber(done ?? 0)}/${formatNumber(total)}` : ""]
          .filter(Boolean)
          .join(" "),
      );
    }
    if (dryRun.value) return dryRun.value;
    if (state === "error") return says(asString(job.value["error"]), "down");
    return state === "done" ? says(t("admin:data.migrate.done"), "ok") : null;
  });

  /** The server of the form; a password or an encryption written in the address goes to its own field. */
  function target(): CorpsCibleBase | null {
    const server = serverAt(dbForm.value.address);
    if (!server) return null;
    const { password, tls } = server;
    dbForm.value = {
      address: password || tls ? databaseAddress(server) : dbForm.value.address,
      password: password ?? dbForm.value.password,
      tls: tls ?? dbForm.value.tls,
    };
    return {
      ...server,
      backend: "postgres",
      tls: dbForm.value.tls,
      password: dbForm.value.password ?? undefined,
    };
  }
  function unreadable(): void {
    dbProbe.value = probed("down", t("admin:database.unreadable"));
  }

  const loadDatabase = pageReader(http, "loadDatabase", URL_DATABASE, schemaReponseBase, (reply) => {
    const untouched = typed() === JSON.stringify(kept.value);
    dbState.value = reply;
    if (untouched) dbForm.value = { ...kept.value };
    job.value = reply.job;
    if (dbMoving.value) follow();
  });
  /** Reads the move again while it runs, for as long as the session lasts. */
  function follow(alive = captureSession(http.session)): void {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void (async () => {
        if (!alive()) return;
        if (document.hidden) return follow(alive);
        const r = await http.get(`${URL_DATABASE}/job`, schemaEtatTacheBase);
        if (r.type === "ok") job.value = r.value;
        if (alive() && dbMoving.value) follow(alive);
      })();
    }, POLL_MS);
  }

  /** Asks the server something about the target: its answer, else why there is none; `null` when the session guard has said it all. */
  async function ask(path: string, body: CorpsCibleBase): Promise<Reply | null> {
    const r = await http.post(URL_DATABASE + path, body, schemaReponseEssaiBase);
    if (r.type === "ok") return r.value;
    const error = failureText(r);
    return error === null ? null : { ok: false, error };
  }
  const refusal = (reply: Reply): string => reply.error || t("admin:data.unknown_error");

  async function testDatabase(): Promise<void> {
    dryRun.value = null;
    dbReady.value = false;
    const body = target();
    if (!body) return unreadable();
    const tried = typed();
    dbProbe.value = probed("busy");
    const reply = await ask("/test", body);
    if (tried !== typed()) return;
    if (!reply?.ok) {
      dbProbe.value = reply && probed("down", refusal(reply));
      return;
    }
    const tables = asNumber(reply["tables"]) || 0;
    dbReady.value = reply["empty"] === true;
    const holds = reply["partial"]
      ? t("admin:database.partial")
      : dbReady.value
        ? t("admin:database.empty")
        : t("admin:database.not_empty", { count: tables, n: formatNumber(tables) });
    dbProbe.value = probed(
      dbReady.value ? "ok" : "warn",
      [asString(reply["version"]), holds].join(" · "),
      reply["unaccent"] === false ? [t("admin:database.no_unaccent")] : [],
    );
  }
  async function simulateDatabase(): Promise<void> {
    const body = target();
    if (!body) return unreadable();
    await whileBusy(dbBusy, async () => {
      const reply = await ask("/simulate", body);
      dryRun.value = reply && (reply.ok ? says(dryRunText(reply), "ok") : says(refusal(reply), "down"));
    });
  }
  async function start(reply: Reply | null): Promise<void> {
    if (!reply) return;
    if (!reply.ok) {
      ctx.showToast(refusal(reply), "error");
      return;
    }
    job.value = { state: "running", step: "preparing" };
    follow();
  }
  async function migrateDatabase(): Promise<void> {
    const body = target();
    if (!body) return unreadable();
    const confirmed = await ctx.openTypedConfirm(
      t("admin:data.migrate.confirm_title"),
      t("admin:data.migrate.confirm_text"),
      t("admin:data.migrate.confirm_word"),
      t("admin:data.migrate.confirm_action"),
    );
    if (confirmed) await start(await ask("/migrate", body));
  }
  async function revertDatabaseToSqlite(): Promise<void> {
    const confirmed = await ctx.openConfirm(
      t("admin:data.revert.title"),
      t("admin:data.revert.text"),
      true,
      t("admin:data.revert.confirm"),
    );
    if (!confirmed) return;
    const r = await http.post(`${URL_DATABASE}/sqlite`, {}, schemaReponseEssaiBase);
    const error = r.type === "ok" ? null : failureText(r);
    await start(r.type === "ok" ? r.value : error === null ? null : { ok: false, error });
  }

  /** Keeps the server for a later move; the database in use does not change. */
  async function saveDatabase(): Promise<boolean> {
    const body = target();
    if (!body) {
      unreadable();
      ctx.showToast(t("admin:database.unreadable"), "error");
      return false;
    }
    const r = await send(b, "POST", `${URL_DATABASE}/save`, "admin:data.toast.failed", {
      json: body,
      schema: schemaReponseEnregistrementBase,
      detail: true,
    });
    if (!r || !dbState.value) return false;
    dbState.value = { ...dbState.value, saved: r.value.saved };
    dbForm.value = { ...kept.value };
    return true;
  }
  declareDraft({
    id: "database",
    page: "database",
    get label() {
      return t("admin:data.connection.postgresql");
    },
    inProgress: () => dbState.value !== null && typed() !== JSON.stringify(kept.value),
    save: saveDatabase,
    discard: () => {
      dbForm.value = { ...kept.value };
    },
  });

  return {
    dbState,
    dbForm,
    dbProbe,
    dbReady,
    dbBusy,
    dbPassword,
    dbMoving,
    dbOutcome,
    writeDbPassword: (draft: string | null): void => {
      dbForm.value.password = draft;
    },
    loadDatabase,
    /** A password never stays readable in the address. */
    splitDatabaseAddress: () => void target(),
    testDatabase,
    simulateDatabase,
    migrateDatabase,
    revertDatabaseToSqlite,
  };
}
