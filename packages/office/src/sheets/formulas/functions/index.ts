// SPDX-License-Identifier: MIT
/** packages/office/src/sheets/formulas/functions/index.ts — the functions computed here so that a file shows its results everywhere at once; any other is computed by Excel when it opens the file. */
import type { Functions } from "./arguments";
import { ARRAYS } from "./arrays";
import { CRITERIA } from "./criteria";
import { DATES } from "./date";
import { FINANCE } from "./finance";
import { LOGIC } from "./logic";
import { LOOKUP } from "./lookup";
import { NUMBERS } from "./numbers";
import { TEXTS } from "./text";

export type { Argument, Compute, Situation } from "./arguments";

export const COMPUTED: Functions = {
  ...NUMBERS,
  ...CRITERIA,
  ...LOGIC,
  ...LOOKUP,
  ...TEXTS,
  ...DATES,
  ...FINANCE,
  ...ARRAYS,
};
/** Later names of the same functions. */
export const SAME_AS: Readonly<Record<string, string>> = {
  "RANK.EQ": "RANK",
  "STDEV.S": "STDEV",
  "STDEV.P": "STDEVP",
  "VAR.S": "VAR",
  "VAR.P": "VARP",
  "PERCENTILE.INC": "PERCENTILE",
  "QUARTILE.INC": "QUARTILE",
  "MODE.SNGL": "MODE",
  "FORECAST.LINEAR": "FORECAST",
  PEARSON: "CORREL",
};
