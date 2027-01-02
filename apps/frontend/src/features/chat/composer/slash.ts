// SPDX-License-Identifier: MIT
/** apps/frontend/src/features/chat/composer/slash.ts — composer "/" menu: the command being typed, the rows it gives, the keyboard and the text it writes back. */
import { computed, ref } from "vue";
import type { Ref } from "vue";

import { t } from "../../../platform/i18n";
import { log } from "../../../platform/log";
import { foldText } from "../../../utils/pure-utils.ts";
import { createCommands, searchRows } from "./slash-commands.ts";
import type { SlashCommand, SlashContext, SlashRow } from "./slash-commands.ts";
import { closest, forgetTexts, oneMistake, rankFor, wordsOf } from "./slash-search.ts";

/** Commands whose list is also searched from the first level, in the order of equal matches. */
const DIRECT = ["settings", "skills", "template", "prompt"];

interface SlashRefs {
  readonly inputRef: Ref<HTMLTextAreaElement | null>;
  readonly inputMessage: Ref<string>;
  readonly showMentionDropdown: Ref<boolean>;
}

export interface SlashDeps {
  showToast(message: string, type?: string): void;
  readonly autoResize?: (() => void) | undefined;
  /** What the commands act on; read at the first "/", once the chat is complete. */
  slash(): SlashContext;
}

/** The "/" being typed: its place in the message and the text after it. */
interface Typed {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** The command opens the message: the text after it can be its own. */
  readonly leads: boolean;
  /** The whole message when it was read: changed by anything but the keyboard, it is no longer being typed. */
  readonly message: string;
}

/** What ticked a box: Space, or a click, after which the hands go back to the message. */
type Tick = "key" | "click";

interface Level {
  /** Command whose list or typed text is shown; `null` on the first level. */
  readonly command: SlashCommand | null;
  /** Text after the command name, and what it searches once its verb is taken off. */
  readonly filter: string;
  readonly search: string;
  /** `null` while the list is being read. */
  readonly rows: readonly SlashRow[] | null;
  readonly shown: boolean;
}

/** The menu as its component draws it. */
export interface SlashView {
  readonly command: SlashCommand | null;
  readonly filter: string;
  readonly rows: readonly SlashRow[];
  readonly index: number;
  /** The active row waits for its confirmation. */
  readonly asking: boolean;
  readonly keys: string;
  /** Shown in place of the rows. */
  readonly message: string;
}

export function createSlashMenu(refs: SlashRefs, ctx: SlashDeps) {
  const { inputRef, inputMessage, showMentionDropdown } = refs;
  const typed = ref<Typed | null>(null);
  const activeKey = ref<string | null>(null);
  const asking = ref<string | null>(null);
  /** Level last opened: its list is read once. */
  let opened: SlashCommand | "first" | null = null;
  /** Last tick since the list opened. */
  let ticked: Tick | null = null;
  /** Start of the "/" closed by Escape: it stays closed while it is being typed. */
  let closedAt = -1;
  /** Row chosen by an arrow, not only found by the typing. */
  const picked = ref<string | null>(null);
  /** The message is leaving: a command it starts with is its text. */
  let isLeaving = false;

  let table: readonly SlashCommand[] | null = null;
  const commands = (): SlashCommand[] =>
    (table ??= createCommands(ctx.slash(), ctx.showToast)).filter((c) => !c.hidden?.());
  const find = (name: string | undefined): SlashCommand | undefined =>
    name ? commands().find((c) => c.name === name.toLowerCase()) : undefined;

  const commandRow = (command: SlashCommand): SlashRow => ({
    key: command.name,
    title: t(command.label),
    words: t(command.keywords),
    detail: t(command.desc),
    note: command.state?.(),
    icon: command.icon,
    refusal: command.refusal?.(),
    command,
    run: command.run,
  });

  /** Direct lists as the first level shows them, kept from one key to the next; `null` for the one still being read. */
  const direct = computed(() =>
    DIRECT.flatMap((name) => find(name) ?? []).map(
      (from) =>
        from
          .rows?.("")
          ?.filter((row) => !row.listOnly)
          .map((row): SlashRow => ({
            ...row,
            key: `${from.name}:${row.key}`,
            from,
            icon: row.icon ?? from.icon,
            checked: undefined,
            run: row.checked ? undefined : row.run,
            note: [row.checked ? t("chat:composer.slash.skills.pinned") : row.note, t(from.label)]
              .filter(Boolean)
              .join(" · "),
          })) ?? null,
    ),
  );

  /** First level: commands, then what the direct lists hold, the closest first; `null` while these are read. In a sentence, a path is not a command: only what starts a name or a title is found. */
  function searchAll(text: string, leads: boolean): SlashRow[] | null {
    const q = foldText(text).trim();
    if (!q) return commands().map((c) => ({ ...commandRow(c), group: t(c.group) }));
    // Two letters only find names and titles.
    const rankOf = rankFor(q, !leads ? 1 : q.length > 2 ? 4 : 2);
    // The pages of Settings carry the names of many paths.
    const lists = q.length > 1 ? direct.value.slice(leads ? 0 : 1) : [];
    const named = commands()
      .map(commandRow)
      .filter((row) => leads || !row.refusal || row.key === q);
    const found = closest([...named, ...lists.flatMap((list) => list ?? [])], (row) =>
      row.command?.name === q ? -2 : row.command?.name.startsWith(q) ? -1 : rankOf(row),
    );
    if (found.length) return found;
    if (!leads) return [];
    // A mistake in a name comes before one in a word of a title.
    const near = closest(q.length > 3 ? commands() : [], (c) =>
      oneMistake(q, c.name) ? 0 : wordsOf(t(c.label)).some((w) => oneMistake(q, w)) ? 1 : null,
    );
    if (near.length) return near.map((c) => ({ ...commandRow(c), near: true }));
    if (/\s/.test(text)) return [];
    // The text may name what is still being read.
    if (lists.includes(null)) return null;
    return [
      {
        key: "send",
        title: t("chat:composer.slash.send"),
        detail: "/" + text,
        icon: "ph-paper-plane-tilt",
        text: "/" + text,
        sends: true,
        refusal: ctx.slash().isStreaming ? t("chat:composer.slash.not_generating") : "",
      },
    ];
  }

  /** What the text after "/" gives: the commands it finds, or the list of the command it names. */
  function levelOf({ text, leads }: Typed): Level {
    const [, name, after = ""] = /^([\w-]+)\s([^]*)$/.exec(text) ?? [];
    const command = find(name);
    const filter = after.trim();
    const first = (rows: SlashRow[] | null): Level => ({
      command: null,
      filter,
      search: filter,
      rows,
      shown: !rows || rows.length > 0,
    });
    if (!command) return first(searchAll(text, leads));
    const { typed: own, rows: listOf } = command;
    // Refused: says why, unless the text reads as a sentence that only mentions the command.
    if (command.refusal?.()) {
      const isItsOwn = leads && (!!own || (!!listOf && !/\s/.test(filter)));
      return first(!filter || isItsOwn ? [commandRow(command)] : []);
    }
    if (own && filter && leads) return { command, filter, search: filter, rows: own(filter), shown: true };
    if (!listOf) return first(filter ? [] : [commandRow(command)]);
    const verb = command.verbs?.exec(filter)?.[0] ?? "";
    const search = filter.slice(verb.length).trim();
    const list = listOf(verb.toLowerCase());
    // After a tick, the words that follow may be the message: only titles are searched.
    const rows = list && searchRows(list, search, ticked && command === opened ? 2 : verb ? 4 : 5);
    // What finds nothing is a message: several words, or any word after a text.
    const shown = !rows || !!rows.length || !search || (leads && !/\s|^\//.test(search));
    // An empty list has nothing to search: it says why it is empty.
    return { command, filter, search: list?.length ? search : "", rows, shown };
  }

  /** The "/" being typed before the caret, the first whose menu has something to show; a free text follows a command that opens the message, to its end. An answer to the assistant's questions is a plain text. */
  function read(caret: number): Typed | null {
    const message = inputMessage.value;
    const before = message.slice(0, caret);
    if (!before.includes("/") || ctx.slash().askUserPanel?.open) return null;
    const line = before.lastIndexOf("\n");
    const last = before.lastIndexOf("/");
    let found: Typed | null = null;
    for (const m of before.matchAll(/(^|\s)\/(?!\s)/g)) {
      const start = m.index + (m[1]?.length ?? 0);
      const command = find(/^([\w-]+)\s/.exec(before.slice(start + 1, start + 32))?.[1]);
      const leads = !before.slice(0, start).trim();
      const free = leads && !!command?.typed;
      const isTicked = !!ticked && command === opened;
      if (!free && !isTicked && (start < line || (!command && start < last))) continue;
      if (found && levelOf(found).shown) break;
      const text = (free ? message : before).slice(start + 1);
      const rest = free ? "" : (/^[\w-]+/.exec(message.slice(caret))?.[0] ?? "");
      const end = start + 1 + text.length + (find(text + rest) ? rest.length : 0);
      found = { start, end, text, leads, message };
    }
    return found;
  }

  const level = computed((): Level | null =>
    typed.value?.message === inputMessage.value ? levelOf(typed.value) : null,
  );

  /** A command found by a mistyped name, or by part of a name amid other text: written in full before it can run. */
  const isGuess = (row: SlashRow | undefined): boolean =>
    !!row?.command &&
    !row.refusal &&
    picked.value !== row.key &&
    (row.near || !typed.value?.leads || !!typed.value.message.slice(typed.value.end).trim()) &&
    find(typed.value?.text.trim()) !== row.command;

  const slashView = computed((): SlashView | null => {
    if (!level.value?.shown || showMentionDropdown.value) return null;
    const { command, filter, search, rows: found } = level.value;
    const rows = found ?? [];
    let index = rows.findIndex((r) => r.key === activeKey.value);
    if (index < 0 && !filter) index = rows.findIndex((r) => r.current);
    index = Math.max(0, index);
    const isAsking = !!asking.value && rows[index]?.key === asking.value;
    let message = "";
    if (!found) message = t("common:states.loading");
    else if (!rows.length)
      message =
        command?.empty && !search
          ? command.empty(filter)
          : t("chat:composer.slash.no_result", { text: search });
    return {
      command,
      filter,
      rows,
      index,
      asking: isAsking,
      keys: isAsking
        ? t("chat:composer.slash.keys.question")
        : !command
          ? t(isGuess(rows[index]) ? "chat:composer.slash.keys.guess" : "chat:composer.slash.keys.commands")
          : rows[index]?.checked !== undefined
            ? t("chat:composer.slash.keys.boxes")
            : t("chat:composer.slash.keys.list", {
                gesture: t(command.gesture ?? "chat:composer.slash.gesture.confirm"),
              }),
      message,
    };
  });
  const showSlash = computed(() => slashView.value !== null);

  function slashClose(): void {
    typed.value = null;
    activeKey.value = null;
    asking.value = null;
    opened = null;
    ticked = null;
    forgetTexts();
  }

  /** Writes the message and puts the caret back in it; `null` when the user has gone elsewhere. */
  function write(text: string, caret: number | null): void {
    inputMessage.value = text;
    const el = inputRef.value;
    if (el) {
      // Written now, not at the next render: the caret is in place before the next key.
      el.value = text;
      if (caret !== null) {
        el.focus();
        el.setSelectionRange(caret, caret);
      }
    }
    ctx.autoResize?.();
  }

  /** Puts `text` in place of the command, the caret after it; the draft around it stays. */
  function replace(text: string, isAway = false): void {
    if (!typed.value) return;
    const { start, end } = typed.value;
    const before = inputMessage.value.slice(0, start);
    let after = inputMessage.value.slice(end);
    // A command removed between two spaces leaves one.
    if (!text && /(^|\s)$/.test(before)) after = after.replace(/^[ \t]/, "");
    // As the field writes them: the caret counts one character per line end.
    const written = text.replaceAll("\r\n", "\n");
    write(before + written + after, isAway ? null : start + written.length);
  }

  /** Reads the message again after each input. */
  function onInput(caret = inputRef.value?.selectionEnd ?? 0): void {
    const next = read(caret);
    if (!next?.text || next.start !== closedAt) closedAt = -1;
    typed.value = closedAt < 0 ? next : null;
    activeKey.value = null;
    asking.value = null;
    picked.value = null;
    if (ticked && opened && opened !== "first" && level.value?.command !== opened) {
      // The typing goes on elsewhere: the ticked command leaves the message.
      const message = inputMessage.value;
      const at = message.search(new RegExp(`(?<!\\S)/${opened.name}\\s`));
      const length = opened.name.length + 2;
      slashClose();
      if (at < 0) return onInput(caret);
      write(
        message.slice(0, at) + message.slice(at + length),
        caret > at ? Math.max(at, caret - length) : caret,
      );
      return onInput();
    }
    if (!level.value) return slashClose();
    const { command, rows, shown } = level.value;
    const text = typed.value?.text ?? "";
    if (ticked && command && command === opened && rows && (!rows.length || text.includes("\n"))) {
      // After a tick, a new line or words that find nothing are the message: the command goes.
      replace(text.slice(command.name.length + 1));
      slashClose();
      return onInput();
    }
    if (!shown) return slashClose();
    if (opened !== (command ?? "first")) {
      opened = command ?? "first";
      ticked = null;
      if (command?.open) void command.open();
      else ctx.slash().preloadCatalogue();
    }
    // Fixed now: a list that changes under the eyes keeps the selected row.
    slashSelect(slashView.value?.rows[slashView.value.index]);
  }

  function slashSelect(row: SlashRow | undefined): void {
    if (row?.key !== asking.value) asking.value = null;
    activeKey.value = row?.key ?? null;
  }

  /** Runs a row; Enter first writes a guessed command. A `tick` leaves a list of boxes open; Enter closes it with what is ticked, or takes the active row when nothing was, or when a search found it. */
  async function slashChoose(row: SlashRow, tick?: Tick): Promise<void> {
    const command = slashView.value?.command;
    if (row.refusal) return;
    slashSelect(row);
    const isGuessed = !tick && isGuess(row);
    if (row.command && (!row.run || isGuessed)) return complete(row, isGuessed);
    if (row.question && !asking.value) {
      asking.value = row.key;
      return;
    }
    const name = (row.command ?? row.from ?? command)?.name ?? "";
    const isBox = row.checked !== undefined;
    const isDone = isBox && !tick && (row.checked || (ticked && !level.value?.search));
    if (isBox && tick) {
      replace(`/${name} `);
      onInput();
      ticked = tick;
      slashSelect(row);
    } else if (!row.sends) {
      // After a click, words that find a ticked row are the message.
      replace(row.text ?? (isDone && ticked === "click" ? (level.value?.search ?? "") : ""));
      slashClose();
    }
    if (isDone) return;
    const at = typed.value;
    try {
      const done = await row.run?.();
      // Nothing leaves once the text, the menu or the conversation has changed.
      if (!row.sends || done === false || typed.value !== at || !level.value) return;
      replace(row.text ?? "");
      slashClose();
      isLeaving = true;
      ctx.slash().sendMessage();
    } catch (err) {
      log.warn(`[chat] /${name} failed`, err);
      ctx.showToast(t("chat:composer.slash.failed", { name }), "error");
    } finally {
      isLeaving = false;
    }
  }

  /** Writes the row in full, without running it. */
  function complete(row: SlashRow, isGuessed = false): void {
    const { command = null, from = slashView.value?.command } = row;
    // A guess is written before the space typed after it, and alone when it has its own action: the next Enter runs it.
    if (isGuessed && typed.value?.text.endsWith(" "))
      typed.value = { ...typed.value, end: typed.value.end - 1 };
    const isAlone = isGuessed ? command?.run : !command?.rows && !command?.typed;
    if (command) replace(`/${command.name}${isAlone ? "" : " "}`);
    else if (from?.rows) {
      const verb = row.from ? "" : from.verbs?.exec(slashView.value?.filter ?? "")?.[0];
      const title = row.title.replace(" › ", " ").replace(/\n[^]*/, "");
      replace(`/${[from.name, verb, title].filter(Boolean).join(" ")}`);
    } else return;
    onInput();
    // Another row may carry the same title.
    const same = slashView.value?.rows.find(
      (r) => row.key === (row.from ? `${row.from.name}:${r.key}` : r.key),
    );
    if (same) slashSelect(same);
  }

  /** Escape: the question first, then the menu; a click elsewhere (`outside`) never erases a typed text. */
  function slashDismiss(outside = false): void {
    const view = slashView.value;
    if (!view || !typed.value) return;
    if (view.asking && !outside) {
      asking.value = null;
      return;
    }
    if (view.command && (outside ? !view.filter : !view.command.typed)) replace("", outside);
    else if (!outside) closedAt = typed.value.start;
    slashClose();
  }

  /** "All commands" of the "+" menu: "/" at the caret, the one already there if any. */
  function slashOpen(): void {
    const all = inputMessage.value;
    const at = inputRef.value?.selectionEnd ?? all.length;
    const [, , typedSlash] = /(^|\s)(\/?)$/.exec(all.slice(0, at)) ?? [];
    const slash = typedSlash === undefined ? " /" : typedSlash ? "" : "/";
    closedAt = -1;
    showMentionDropdown.value = false;
    write(all.slice(0, at) + slash + all.slice(at), at + slash.length);
    onInput();
  }

  /** Send: the active row runs when the message is only a command; menu closed, one written in full still runs. After a tick, the message leaves without its command. */
  function slashEnter(): boolean {
    if (isLeaving) return false;
    if (!slashView.value) {
      closedAt = -1;
      if (!find(/^\s*\/([\w-]+)(?!\S)/.exec(inputMessage.value)?.[1])) return false;
      inputMessage.value = inputMessage.value.trimEnd();
      onInput(inputMessage.value.length);
    }
    const view = slashView.value;
    if (!view) return false;
    if (ticked && !view.filter) {
      replace("");
      slashClose();
      return !inputMessage.value.trim();
    }
    if (inputMessage.value.slice(0, typed.value?.start).trim()) return false;
    const row = view.rows[view.index];
    if (row) void slashChoose(row);
    // An empty list says why: its command is no message.
    return !!row || !level.value?.rows || !level.value.search;
  }

  /** Space ticks the active box, unless it ends a word: a verb, a sentence around the command, the message after a click. */
  function spaceTicks(row: SlashRow | undefined, index: number): boolean {
    if (row?.checked === undefined || !typed.value || ticked === "click") return false;
    const { text, leads, end } = typed.value;
    if (inputRef.value?.selectionStart !== end) return false;
    return index > 0 || /\s$/.test(text) || (leads && !!level.value?.search);
  }

  /** Key of the menu; `true` when it was for it. Escape comes from the page's cascade. */
  function slashKeydown(e: KeyboardEvent): boolean {
    const view = slashView.value;
    if (!view || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return false;
    const { rows, index } = view;
    const row = rows[index];
    const isTick = e.key === " " && spaceTicks(row, index);
    if (e.key === "Enter" || isTick) {
      // A held key answers once: a question waits for a second press.
      if (row && !e.repeat) void slashChoose(row, isTick ? "key" : undefined);
    } else if (e.key === "Tab") {
      if (row) complete(row);
    } else if (rows.length > 1 && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      if (ticked) ticked = "key";
      const next = rows[(index + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length];
      picked.value = next?.key ?? null;
      slashSelect(next);
    } else if (e.key === "Backspace" && view.command && !view.filter) {
      // Back to the commands, unless a selection is being erased.
      if (inputRef.value?.selectionStart !== typed.value?.end) return false;
      const { name } = view.command;
      replace("/");
      onInput();
      activeKey.value = name;
    } else return false;
    e.preventDefault();
    return true;
  }

  return {
    showSlash,
    slashView,
    slashCommand: find,
    slashSelect,
    slashChoose,
    slashDismiss,
    slashClose,
    slashOpen,
    slashEnter,
    slashKeydown,
    onInput,
  };
}
