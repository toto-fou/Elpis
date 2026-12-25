// SPDX-License-Identifier: MIT
/** apps/toolhost/src/office/engine/messages.ts — what the host and a thread of the Office engine say to each other. */
import { OfficeError } from "@elpis/office";
import type { Picture, RefusalDetails } from "@elpis/office";

import type { EngineCall, Made } from "./calls";

/** What the host tells a thread when it starts it. */
export interface ThreadData {
  readonly elpis: "office";
  /** File of the library that draws charts. */
  readonly plotter: string;
}

/** An error between two threads, where only the text of a class of ours would arrive. */
export type Fault =
  { readonly message: string; readonly details: RefusalDetails } | { readonly error: Error };

export function toFault(error: unknown): Fault {
  if (!(error instanceof OfficeError))
    return { error: error instanceof Error ? error : new Error(String(error)) };
  const { message, code, fix, example } = error;
  return { message, details: { code, ...(fix ? { fix } : {}), ...(example ? { example } : {}) } };
}

export const fromFault = (fault: Fault): Error =>
  "error" in fault ? fault.error : new OfficeError(fault.message, fault.details);

export type ToThread =
  | { readonly type: "call"; readonly call: EngineCall }
  | { readonly type: "given"; readonly id: number; readonly value: Uint8Array | Picture | string }
  | { readonly type: "refused"; readonly id: number; readonly fault: Fault };

/** What was understood and decided along the way, whatever the end. */
export interface Said {
  readonly fixes: readonly string[];
  readonly warnings: readonly string[];
}

export type FromThread =
  /** A file of the workspace is needed, as it is or as a picture to place. */
  | { readonly type: "ask"; readonly id: number; readonly what: "file" | "picture"; readonly path: string }
  /** `isHeavy`: it took so much memory that the thread is better ended than kept. */
  | ({ readonly type: "made"; readonly made: Made; readonly isHeavy: boolean } & Said)
  | ({ readonly type: "failed"; readonly fault: Fault } & Said);
