// SPDX-License-Identifier: MIT
/** apps/core/src/llm/usage.ts — token counts a provider reported for one request, in the shape the loop, the chat store and the usage reports read. */

/** Keys keep the names the loop reads and stores (OpenAI spelling); every count is a safe integer ≥ 0. */
export interface Usage {
  /** Input, cache read and cache written included. */
  readonly prompt_tokens: number;
  /** Output, reasoning included. */
  readonly completion_tokens: number;
  readonly total_tokens: number;
  /** Cache read and written, both included in `prompt_tokens`; 0 when the provider reported none. */
  readonly cache_read_input_tokens: number;
  readonly cache_creation_input_tokens: number;
}
