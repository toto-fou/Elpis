// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/address-sync.ts — the address bar follows the page shown, and Back, Forward or a link opens the page of its address. */
import { onUnmounted, watch } from "vue";
import type { Ref } from "vue";

import { HOME, addressPath, readAddress, takeReturnAddress } from "../../platform/address";
import type { Address } from "../../platform/address";

interface AddressSyncDeps {
  readonly signedIn: () => boolean;
  readonly currentView: Ref<string>;
  readonly currentChatId: Ref<string | null>;
  readonly openingChat: Ref<string | null>;
  /** Chat that failed to open for a passing reason: its address is kept, a reload tries again. */
  readonly failedChat: Ref<string | null>;
  /** The chat shown has just been created: it takes the place of the new chat. */
  readonly chatIsNew: () => boolean;
  readonly chatDeleted: (id: string) => boolean;
  readonly openProject: () => string | null;
  readonly projectExists: (id: string) => boolean;
  /** Opens the page of an address. */
  open(a: Address): void;
  /** Closes what is open over the page, as Escape does; false when there is nothing. */
  closeLayer(): boolean;
}

/** Rank of a history entry of the application, kept in its state; null for an entry it did not write. */
const rankOf = (state: unknown): number | null => {
  const n = (state as { elpis?: unknown } | null)?.elpis;
  return typeof n === "number" ? n : null;
};

export function createAddressSync(d: AddressSyncDeps) {
  let rank = rankOf(window.history.state) ?? 0;
  window.history.replaceState({ elpis: rank }, "");

  const shown = (): Address => ({
    view: d.currentView.value,
    chat: d.openingChat.value ?? d.currentChatId.value,
    project: d.openProject(),
  });

  function write(replace: boolean): void {
    const path = addressPath(shown());
    if (path === window.location.pathname) return;
    if (replace) window.history.replaceState({ elpis: rank }, "", path);
    else window.history.pushState({ elpis: ++rank }, "", path);
  }

  watch(
    () => ({
      ...shown(),
      opening: d.openingChat.value,
      failed: d.failedChat.value,
      signedIn: d.signedIn(),
    }),
    (now, before) => {
      if (!now.signedIn || !before.signedIn) return;
      // No history entry to come back to: chat that could not be opened, new chat that gets its id, project that is gone.
      const opened = before.opening !== null && now.opening === null;
      if (opened && now.chat === null && d.failedChat.value === before.opening) return;
      const created =
        before.view === "chat" &&
        before.chat === null &&
        now.chat !== null &&
        now.opening === null &&
        d.chatIsNew();
      const gone =
        (before.project !== null && now.project === null && !d.projectExists(before.project)) ||
        (before.chat !== null && now.chat === null && d.chatDeleted(before.chat));
      write(opened || created || gone);
    },
  );

  function onPopState(e: PopStateEvent): void {
    const left = rank;
    rank = rankOf(e.state) ?? rank;
    if (!d.signedIn()) return;
    const asked = readAddress(window.location.pathname);
    if (addressPath(asked) === addressPath(shown())) return;
    if (d.closeLayer()) {
      // Back to the entry just left: one written here, without a click, would be skipped by the next Back of Chrome.
      if (left === rank) write(false);
      else window.history.go(left - rank);
      return;
    }
    d.open(asked);
    write(true);
  }
  window.addEventListener("popstate", onPopState);
  onUnmounted(() => window.removeEventListener("popstate", onPopState));

  return {
    /** Page asked for when the account arrives: the address, or the one kept before an outside sign-in. */
    asked(): Address {
      const kept = readAddress(takeReturnAddress());
      const here = readAddress(window.location.pathname);
      return addressPath(here) === "/" ? kept : here;
    },
    /** Opens the page asked for at start-up. */
    start(asked: Address): void {
      if (addressPath(asked) !== "/") d.open(asked);
      write(true);
    },
    /** Voluntary sign-out: the next account starts from the new chat. */
    reset(): void {
      window.history.replaceState({ elpis: rank }, "", addressPath(HOME));
      takeReturnAddress();
    },
  };
}
