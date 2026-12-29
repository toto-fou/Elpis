// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/dialogs.ts — what the page lends to a module to speak to the user: toast, confirmation, answers of a choice. */

/** Each may be missing: nothing is shown, nothing is confirmed. */
export interface PageDialogs {
  showToast?(message: string, type?: string): void;
  openConfirm?(title: string, text: string, danger: boolean, ok?: string, cancel?: string): Promise<boolean>;
}

export interface DialogChoice {
  id: string;
  label: string;
  tone: string;
}
