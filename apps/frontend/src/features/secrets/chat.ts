// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/chat.ts — secrets attached to the chat: `secret:<name>` chips (existing chat: `PUT /api/chats/:id/secrets`, one request at a time, answers for another chat ignored; new chat: selection kept then sent with the first turn), `/secret` command (list, attach, detach, name completion) and the "+" Secrets submenu (checkboxes). */
import { SECRETS_ATTACHES_MAX } from "@elpis/contracts";
import type { Secret } from "@elpis/contracts";
import { computed, ref } from "vue";
import type { Ref } from "vue";

import { compareText } from "../../platform/format";
import { t } from "../../platform/i18n";
import type { TextKey } from "../../platform/i18n";
import { log } from "../../platform/log";
import type { SecretsApi } from "./api";
import { isAttachable, secretSummary } from "./format";

/** Row of a command menu (same shape as the values of the "/" menu). */
interface MenuValueSecret {
  value: string;
  label: string;
  index?: string;
  iconClass?: string;
}

/** Same shape as the result of a "/" command of the composer. */
interface CommandResultSecret {
  ok: boolean;
  msg?: string;
  info?: boolean;
  silent?: boolean;
}

interface SecretsChatDeps {
  readonly api: SecretsApi;
  readonly currentChatId: Ref<string | null>;
  readonly toast: (message: string, type?: string) => void;
  readonly now?: () => number;
}

const SUBCOMMANDS = [
  { value: "attach", index: "name…", label: "secrets:chat.attach", iconClass: "ph-link" },
  { value: "detach", index: "name|--all", label: "secrets:chat.detach", iconClass: "ph-link-break" },
] as const satisfies readonly { value: string; index: string; label: TextKey; iconClass: string }[];

/** Account secrets re-read for the menus: at most once every 10 s. */
const RELOAD_MS = 10_000;

/** `/secret <verb> <names…>`: verb in lowercase (empty = list), names without duplicates. */
export function parseSecretCommand(raw: string): { verb: string; names: string[] } {
  const words = raw.trim().split(/\s+/u).filter(Boolean);
  const verb = (words[0] ?? "").toLowerCase();
  return { verb, names: [...new Set(words.slice(1).map((m) => m.toLowerCase()))] };
}

const validIds = (rawList: unknown): number[] =>
  Array.isArray(rawList)
    ? rawList.filter((v): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0)
    : [];

/** New set computed from the current set, or a refusal (`info`: nothing to do, no error). */
type ComputeFn = (
  attachedNow: readonly Secret[],
  chat: string | null,
) => readonly Secret[] | { readonly message: string; readonly info?: boolean };

/** Outcome of a change: kept, refused, or stale (conversation changed in the meantime: nothing to say). */
type SetOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string; readonly info?: boolean }
  | { readonly ok: false; readonly stale: true };

const STALE = { ok: false, stale: true } as const;
const sameIds = (a: readonly Secret[], b: readonly Secret[]): boolean =>
  a.length === b.length && a.every((s, i) => s.id === b[i]?.id);

export function createSecretsChat(dep: SecretsChatDeps) {
  const now = dep.now ?? ((): number => Date.now());
  const attached = ref<readonly Secret[]>([]);
  const account = ref<readonly Secret[]>([]);
  /** Account list read (or refused) at least once: before, the "+" shows skeleton rows. */
  const accountLoaded = ref(false);
  let accountAt = 0;
  let pendingRead: Promise<boolean> | null = null;
  /** Selection made on a new chat, not yet sent with a turn. */
  let pendingSeal = false;
  /** Chat opened with secrets whose read has not succeeded yet: the empty chips say nothing. */
  let chipsUnknown = false;
  /** Reads and writes of the attached set, one at a time; a chat change opens a new queue. */
  let queue: Promise<unknown> = Promise.resolve();
  let generation = 0;

  const available = computed(() =>
    account.value.filter((s) => isAttachable(s) && !attached.value.some((a) => a.id === s.id)),
  );
  /** Rows of the "+": attached and attachable secrets, by name; `null` before the first account read. */
  const menu = computed<readonly Secret[] | null>(() =>
    accountLoaded.value
      ? [...attached.value, ...available.value].sort((a, b) => compareText(a.name, b.name))
      : null,
  );

  /** Account secrets re-read at most every 10 s (or `force`); `false` if the read failed. */
  async function readAccount(force = false): Promise<boolean> {
    if (pendingRead) return pendingRead;
    if (!force && accountAt && now() - accountAt < RELOAD_MS) return true;
    pendingRead = (async () => {
      const r = await dep.api.list("compte");
      accountLoaded.value = true;
      if (!r.ok) return false;
      account.value = [...r.value].sort((a, b) => compareText(a.name, b.name));
      accountAt = now();
      return true;
    })().finally(() => {
      pendingRead = null;
    });
    return pendingRead;
  }

  /** `/secret` menus: account secrets re-read at most every 10 s. */
  function refresh(): void {
    void readAccount();
  }

  /** Task queued: it runs after the previous one and knows whether the conversation changed since. */
  function enqueue<T>(task: (gen: number) => Promise<T>): Promise<T> {
    const gen = generation;
    const outcome = queue.then(
      () => task(gen),
      () => task(gen),
    );
    queue = outcome.then(
      () => undefined,
      (err: unknown) => {
        log.debug("[secrets] queued task failed, reported to its caller", err);
      },
    );
    return outcome;
  }

  function newChat(): void {
    generation++;
    queue = Promise.resolve();
    pendingSeal = false;
    chipsUnknown = false;
    attached.value = [];
  }

  const isCurrent = (gen: number, chat: string | null): boolean =>
    gen === generation && dep.currentChatId.value === chat;

  /** Chips re-read from the server, after the changes in progress; ignored if the chat changed. */
  function reload(chatId: string): Promise<void> {
    return enqueue(async (gen) => {
      if (!isCurrent(gen, chatId)) return;
      const r = await dep.api.attached(chatId);
      if (isCurrent(gen, chatId) && r.ok) {
        attached.value = r.value;
        chipsUnknown = false;
      }
    });
  }

  /** Chat set re-read if its read at opening failed: nothing is computed on unknown chips. */
  async function ensureSet(gen: number, chat: string): Promise<SetOutcome | null> {
    if (!chipsUnknown) return null;
    const r = await dep.api.attached(chat);
    if (!isCurrent(gen, chat)) return STALE;
    if (!r.ok) return { ok: false, message: r.message || t("secrets:chat.chat_unreadable") };
    attached.value = r.value;
    chipsUnknown = false;
    return null;
  }

  /** Change of the set computed on up-to-date chips; a secret deleted elsewhere (`secret_unknown`) re-reads the set and replays the computation once. */
  function mutate(compute: ComputeFn): Promise<SetOutcome> {
    return enqueue(async (gen): Promise<SetOutcome> => {
      const chat = dep.currentChatId.value;
      if (gen !== generation) return STALE;
      const before = chat ? await ensureSet(gen, chat) : null;
      if (before) return before;
      const nextSet = compute(attached.value, chat);
      if ("message" in nextSet) return { ok: false, ...nextSet };
      if (nextSet.length > SECRETS_ATTACHES_MAX)
        return { ok: false, message: t("secrets:chat.max_per_chat", { max: SECRETS_ATTACHES_MAX }) };
      if (!chat) {
        attached.value = [...nextSet];
        pendingSeal = nextSet.length > 0;
        return { ok: true };
      }
      if (sameIds(nextSet, attached.value)) return { ok: true };
      let r = await dep.api.attach(
        chat,
        nextSet.map((s) => s.id),
      );
      if (!r.ok && r.code === "secret_unknown" && isCurrent(gen, chat)) {
        const reread = await dep.api.attached(chat);
        if (!isCurrent(gen, chat)) return STALE;
        if (reread.ok) {
          attached.value = reread.value;
          const again = compute(reread.value, chat);
          if ("message" in again) return { ok: false, ...again };
          r = await dep.api.attach(
            chat,
            again.map((s) => s.id),
          );
        }
      }
      if (!isCurrent(gen, chat)) return STALE;
      if (!r.ok) return { ok: false, message: r.message || t("secrets:chat.not_saved") };
      attached.value = r.value;
      pendingSeal = false;
      return { ok: true };
    });
  }

  /** Chat loaded: its saved ids (the conversation's `secrets`); metadata re-read if there are any. */
  function applyFromChat(ids: unknown, chatId: string): void {
    newChat();
    if (!chatId || !validIds(ids).length) return;
    chipsUnknown = true;
    void reload(chatId);
  }

  function reset(): void {
    newChat();
  }

  function clear(): void {
    reset();
    account.value = [];
    accountLoaded.value = false;
    accountAt = 0;
  }

  /** Ids to send with the first turn of a new chat; `null`: nothing to seal (the server's set stays). */
  function pending(): number[] | null {
    return pendingSeal && attached.value.length ? attached.value.map((s) => s.id) : null;
  }

  /** First turn accepted: the server attached the set before the stream; the chips are re-read from it. */
  function sent(chatId: string): void {
    if (dep.currentChatId.value !== chatId) return;
    pendingSeal = false;
    void reload(chatId);
  }

  /** Account list changed elsewhere (Settings): menus re-read, chips resynced. */
  function accountChanged(): void {
    accountAt = 0;
    const chat = dep.currentChatId.value;
    if (chat && !pendingSeal && attached.value.length) void reload(chat);
  }

  async function detach(id: number): Promise<void> {
    const r = await mutate((attachedNow) => attachedNow.filter((s) => s.id !== id));
    if (!r.ok && !("stale" in r)) dep.toast(r.message, "error");
  }

  /** Secrets submenu of the "+" opened: account list re-read (at most every 10 s), a failure is reported. */
  async function openMenu(): Promise<void> {
    if (!(await readAccount())) dep.toast(t("secrets:chat.list_failed"), "error");
  }

  /** Checkbox of the "+": an attached secret is detached, otherwise attached to the conversation as with `/secret attach`. */
  async function toggle(s: Secret): Promise<void> {
    if (attached.value.some((a) => a.id === s.id)) return detach(s.id);
    const r = await attachNames([s.name]);
    if (!r.ok && !r.silent && r.msg) dep.toast(r.msg, "error");
  }

  function values(before: readonly string[]): readonly MenuValueSecret[] {
    const sub = before[0];
    if (sub === undefined) return SUBCOMMANDS.map((c) => ({ ...c, label: t(c.label) }));
    const alreadyNamed = new Set(before.slice(1).map((m) => m.toLowerCase()));
    if (sub === "attach")
      return available.value
        .filter((s) => !alreadyNamed.has(s.name))
        .map((s) => ({ value: s.name, label: secretSummary(s), iconClass: "ph-key" }));
    if (sub === "detach" && attached.value.length)
      return [
        { value: "--all", label: t("secrets:chat.detach_all"), iconClass: "ph-link-break" },
        ...attached.value
          .filter((s) => !alreadyNamed.has(s.name))
          .map((s) => ({ value: s.name, label: secretSummary(s), iconClass: "ph-key" })),
      ];
    return [];
  }

  async function showList(): Promise<CommandResultSecret> {
    const [, setOutcome] = await Promise.all([
      readAccount(true),
      enqueue((gen) => {
        const chat = dep.currentChatId.value;
        return chat ? ensureSet(gen, chat) : Promise.resolve(null);
      }),
    ]);
    if (setOutcome) return toResult(setOutcome, "");
    const names = (l: readonly Secret[]): string => l.map((s) => s.name).join(", ") || t("secrets:chat.none");
    return {
      ok: true,
      info: true,
      msg: t("secrets:chat.listing", {
        attached: names(attached.value),
        available: names(available.value),
      }),
    };
  }

  /** New chat: no call to judge it; the server's rule (browser kind, verified) is applied here. */
  function localRefusal(s: Secret): string | null {
    if (s.kind !== "web-login" && s.kind !== "http-auth")
      return t("secrets:chat.wrong_kind", { name: s.name, kind: s.kind });
    if (s.state !== "active") return t("secrets:chat.unverified", { name: s.name });
    return null;
  }

  /** Command result for an outcome: a stale outcome (chat changed) says nothing. */
  function toResult(r: SetOutcome, successMsg: string): CommandResultSecret {
    if (r.ok) return { ok: true, msg: successMsg };
    if ("stale" in r) return { ok: false, silent: true };
    return r.info ? { ok: true, info: true, msg: r.message } : { ok: false, msg: r.message };
  }

  async function attachNames(nameArgs: readonly string[]): Promise<CommandResultSecret> {
    if (!nameArgs.length) return { ok: false, msg: t("secrets:chat.usage_attach") };
    await readAccount();
    let reread = false;
    const foundList: Secret[] = [];
    for (const wanted of nameArgs) {
      let found = account.value.find((x) => x.name === wanted);
      if (!found && !reread) {
        reread = true;
        await readAccount(true);
        found = account.value.find((x) => x.name === wanted);
      }
      if (!found) return { ok: false, msg: t("secrets:chat.unknown_secret", { name: wanted }) };
      foundList.push(found);
    }
    let added: string[] = [];
    const r = await mutate((attachedNow, chat) => {
      const nextSet = [...attachedNow];
      added = [];
      for (const s of foundList) {
        const refusal = chat ? null : localRefusal(s);
        if (refusal) return { message: refusal };
        if (nextSet.some((x) => x.id === s.id)) continue;
        nextSet.push(s);
        added.push(s.name);
      }
      return added.length
        ? nextSet
        : { message: t("secrets:chat.already_attached", { names: nameArgs.join(", ") }), info: true };
    });
    return toResult(r, t("secrets:chat.attached", { names: added.join(", ") }));
  }

  async function detachNames(nameArgs: readonly string[]): Promise<CommandResultSecret> {
    if (!nameArgs.length) return { ok: false, msg: t("secrets:chat.usage_detach") };
    const allFlag = nameArgs.includes("--all");
    let removed: string[] = [];
    const r = await mutate((attachedNow) => {
      if (!attachedNow.length) return { message: t("secrets:chat.nothing_attached"), info: true };
      const missing = allFlag ? undefined : nameArgs.find((n) => !attachedNow.some((s) => s.name === n));
      if (missing !== undefined) return { message: t("secrets:chat.not_attached", { name: missing }) };
      removed = allFlag ? attachedNow.map((s) => s.name) : [...nameArgs];
      return allFlag ? [] : attachedNow.filter((s) => !nameArgs.includes(s.name));
    });
    return toResult(r, t("secrets:chat.detached", { names: removed.join(", ") }));
  }

  async function launch(raw: string): Promise<CommandResultSecret> {
    const { verb, names } = parseSecretCommand(raw);
    if (verb === "") return showList();
    if (verb === "attach") return attachNames(names);
    if (verb === "detach") return detachNames(names);
    return { ok: false, msg: t("secrets:chat.unknown_subcommand", { verb }) };
  }

  return {
    attached,
    account,
    available,
    menu,
    openMenu,
    toggle,
    refresh,
    reload,
    applyFromChat,
    reset,
    clear,
    pending,
    sent,
    accountChanged,
    detach,
    /** `/secret` command read by the composer's "/" menu. */
    command: {
      available: (): boolean => true,
      values,
      refresh,
      launch,
    },
  };
}

export type SecretsChat = ReturnType<typeof createSecretsChat>;
