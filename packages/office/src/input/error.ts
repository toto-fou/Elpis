// SPDX-License-Identifier: MIT
/** packages/office/src/input/error.ts — a refusal written for the model: what is wrong, how to correct it, an example. */

export interface RefusalDetails {
  code: string;
  fix?: string;
  example?: unknown;
}

export class OfficeError extends Error {
  override name = "OfficeError";
  readonly code: string;
  readonly fix: string | undefined;
  readonly example: unknown;

  constructor(message: string, details: RefusalDetails) {
    super(message);
    this.code = details.code;
    this.fix = details.fix;
    this.example = details.example;
  }
}
