// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/secrets/chat.ts — secrets attached to the chat: `secret:<name>` chips (existing chat: `PUT /api/chats/:id/secrets`, one request at a time, answers for another chat ignored; new chat: selection kept then sent with the first turn), and the boxes of the "/" and "+" menus. */
import { SECRETS_ATTACHES_MAX } from "@elpis/contracts";
import type { Secret } from "@elpis/contracts";
import { computed, ref } from "vue";
import type { Ref } from "vue";

import { compareText } from "../../platform/format";
import { t } from "../../platform/i18n";
import { log } from "../../platform/log";
import type { SecretsApi } from "./api";
import { isAttachable } from "./format";

interface SecretsChatDeps {
  readonly api: SecretsApi;
  readonly currentChatId: Ref<string | null>;
  readonly toast: (message: string, type?: string) => void;
  readonly now?: () => number;
}

/** Account secrets re-read for the menus: at most once every 10 s. */
const RELOAD_MS = 10_000;

const validIds = (rawList: unknown): number[] =>
  Array.isArray(rawList)
    ? rawList.filter((v): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0)
    : [];

/** New set computed from the current set. */
type ComputeFn = (attachedNow: readonly Secret[]) => readonly Secret[];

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
  let queue = Promise.resolve();
  let generation = 0;

  const refuse = (message: string): void => dep.toast(message, "error");

  /** Rows of the menus: attached and attachable secrets, by name; `null` before the first account read. */
  const menu = computed<readonly Secret[] | null>(() => {
    if (!accountLoaded.value) return null;
    const isAttached = (s: Secret): boolean => attached.value.some((a) => a.id === s.id);
    const others = account.value.filter((s) => isAttachable(s) && !isAttached(s));
    return [...attached.value, ...others].sort((a, b) => compareText(a.name, b.name));
  });

  /** Account secrets re-read at most every 10 s; `false` if the read failed. */
  async function readAccount(): Promise<boolean> {
    if (pendingRead) return pendingRead;
    if (accountAt && now() - accountAt < RELOAD_MS) return true;
    pendingRead = (async () => {
      const r = await dep.api.list("compte");
      accountLoaded.value = true;
      if (!r.ok) return false;
      account.value = r.value;
      accountAt = now();
      return true;
    })().finally(() => {
      pendingRead = null;
    });
    return pendingRead;
  }

  /** Task queued: it runs after the previous one and knows whether the conversation changed since. */
  function enqueue(task: (gen: number) => Promise<void>): Promise<void> {
    const gen = generation;
    const outcome = queue.then(() => task(gen));
    queue = outcome.catch((err: unknown) => {
      log.debug("[secrets] queued task failed, reported to its caller", err);
    });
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
  async function ensureSet(gen: number, chat: string): Promise<boolean> {
    if (!chipsUnknown) return true;
    const r = await dep.api.attached(chat);
    if (!isCurrent(gen, chat)) return false;
    if (r.ok) {
      attached.value = r.value;
      chipsUnknown = false;
    } else refuse(r.message || t("secrets:chat.chat_unreadable"));
    return r.ok;
  }

  /** Change asked by a chip or a box, computed on up-to-date chips: a refusal is shown, unless the chat changed; a secret deleted elsewhere (`secret_unknown`) re-reads the set and replays the computation once. */
  function change(compute: ComputeFn): Promise<void> {
    return enqueue(async (gen) => {
      const chat = dep.currentChatId.value;
      if (gen !== generation || (chat && !(await ensureSet(gen, chat)))) return;
      const nextSet = compute(attached.value);
      if (nextSet.length > SECRETS_ATTACHES_MAX)
        return refuse(t("secrets:chat.max_per_chat", { max: SECRETS_ATTACHES_MAX }));
      if (!chat) {
        attached.value = [...nextSet];
        pendingSeal = nextSet.length > 0;
        return;
      }
      if (sameIds(nextSet, attached.value)) return;
      let r = await dep.api.attach(
        chat,
        nextSet.map((s) => s.id),
      );
      if (!r.ok && r.code === "secret_unknown" && isCurrent(gen, chat)) {
        const reread = await dep.api.attached(chat);
        if (!isCurrent(gen, chat)) return;
        if (reread.ok) {
          attached.value = reread.value;
          r = await dep.api.attach(
            chat,
            compute(reread.value).map((s) => s.id),
          );
        }
      }
      if (!isCurrent(gen, chat)) return;
      if (!r.ok) return refuse(r.message || t("secrets:chat.not_saved"));
      attached.value = r.value;
      pendingSeal = false;
    });
  }

  /** Chat loaded: its saved ids (the conversation's `secrets`); metadata re-read if there are any. */
  function applyFromChat(ids: unknown, chatId: string): void {
    newChat();
    if (!chatId || !validIds(ids).length) return;
    chipsUnknown = true;
    void reload(chatId);
  }

  function clear(): void {
    newChat();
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

  const detach = (id: number): Promise<void> =>
    change((attachedNow) => attachedNow.filter((s) => s.id !== id));
  const detachAll = (): Promise<void> => change(() => []);

  /** Secrets list of a menu opened: account list re-read (at most every 10 s), a failure is reported. */
  async function openMenu(): Promise<void> {
    if (!(await readAccount())) dep.toast(t("secrets:chat.list_failed"), "error");
  }

  /** Box of a secret: an attached one is detached, any other is attached to the conversation. */
  function toggle(s: Secret): Promise<void> {
    if (attached.value.some((a) => a.id === s.id)) return detach(s.id);
    return change((attachedNow) =>
      attachedNow.some((a) => a.id === s.id) ? attachedNow : [...attachedNow, s],
    );
  }

  return {
    attached,
    menu,
    openMenu,
    toggle,
    reload,
    applyFromChat,
    clear,
    pending,
    sent,
    accountChanged,
    detach,
    detachAll,
  };
}

export type SecretsChat = ReturnType<typeof createSecretsChat>;
