// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/previews/error.ts — a preview that cannot be made: a stable code for the interface, an HTTP status, a short message. */

export class PreviewError extends Error {
  override name = "PreviewError";
  readonly code: string;
  readonly status: number;

  constructor(code: string, status: number, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
