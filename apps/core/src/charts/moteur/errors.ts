// SPDX-License-Identifier: MIT
/** apps/core/src/charts/moteur/errors.ts — the engine refused data it cannot draw; the message is what the model reads. */

export class ChartDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChartDataError";
  }
}
