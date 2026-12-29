// SPDX-License-Identifier: MIT
/** apps/frontend/src/app/root/console-keys.ts — keyboard of the console: large windows that hold the focus and Esc cascade (topmost element first). */
import type { Ref } from "vue";

import type { SurfaceAdmin } from "../../features/admin/console";
import { closeOpenLayer } from "../../utils/layers";
import type { ModalState } from "./chrome";
import { flagLayer, holdFocus, layer, pageKeys } from "./page-keys";

interface ConsoleKeysState {
  readonly admin: Pick<
    SurfaceAdmin,
    | "paletteOpen"
    | "closePalette"
    | "adminMeOpen"
    | "dashMenu"
    | "adminTab"
    | "secretsInstance"
    | "engineDrawer"
    | "closeEngineDrawer"
    | "resetTarget"
    | "transferModal"
    | "closeTransferModal"
  >;
  readonly modalState: Ref<ModalState>;
  readonly showNewUserModal: Ref<boolean>;
  readonly showHelpModal: Ref<boolean>;
  readonly runDetails: Ref<unknown>;
  closeRunDetails(): void;
  handleModalCancel(): void;
}

/** Listener to install in capture (see `pageKeys`). */
export function createConsoleKeys(s: ConsoleKeysState): (e: KeyboardEvent) => void {
  const a = s.admin;
  const largeWindowOpen = (): boolean =>
    s.showHelpModal.value || !!s.runDetails.value || !!a.resetTarget.value || s.showNewUserModal.value;
  holdFocus(largeWindowOpen);

  const layers: readonly (() => boolean)[] = [
    // Confirmation or input window: top of the stack, gate of every destructive action.
    layer(
      () => s.modalState.value.isOpen,
      () => s.handleModalCancel(),
    ),
    layer(
      () => a.paletteOpen.value,
      () => a.closePalette(),
    ),
    flagLayer(() => a.adminMeOpen),
    layer(
      () => a.dashMenu.value,
      () => (a.dashMenu.value = null),
    ),
    // Secrets table (⋯ menu, confirmation, panel, creation): closed before its page.
    () => a.adminTab.value === "secrets" && a.secretsInstance.closeLayer(),
    layer(
      () => a.engineDrawer.value,
      () => a.closeEngineDrawer(),
    ),
    layer(
      () => a.resetTarget.value,
      () => (a.resetTarget.value = null),
    ),
    flagLayer(() => s.showNewUserModal),
    layer(
      () => s.runDetails.value,
      () => s.closeRunDetails(),
    ),
    // Transfer: closable only once finished.
    layer(
      () => {
        const t = a.transferModal.value;
        return t.active && (t.done || t.error);
      },
      () => a.closeTransferModal(),
    ),
    flagLayer(() => s.showHelpModal),
    closeOpenLayer,
  ];

  return pageKeys({
    // The confirmation window keeps its own trap.
    tabHeld: () => largeWindowOpen() && !s.modalState.value.isOpen,
    escape: () => layers.some((close) => close()),
  });
}
