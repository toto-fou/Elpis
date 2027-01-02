// SPDX-License-Identifier: MIT
/** apps/frontend/src/platform/echarts.ts — what the interface uses of ECharts, loaded on demand as a script of the page. */
import { findLanguage } from "@elpis/i18n";

import { activeLanguage } from "./i18n";
import { ensureVendor } from "./vendor";

export interface EchartsChart {
  setOption(option: unknown, opts?: { notMerge?: boolean }): void;
  resize(): void;
  getWidth(): number;
  getHeight(): number;
  dispose(): void;
  getDataURL(opts: { type: string; pixelRatio: number; backgroundColor: string }): string;
  /** Place in the drawing of a point of its axes, and back. */
  convertToPixel(finder: object, value: readonly number[]): number[];
  convertFromPixel(finder: object, place: readonly number[]): number[];
  containPixel(finder: object, place: readonly number[]): boolean;
}

export interface Echarts {
  registerTheme(name: string, theme: unknown): void;
  init(el: HTMLElement, theme: string | null, opts: { renderer: string; locale: string }): EchartsChart;
}

/** The library, once it is loaded. */
export const echarts = (): Echarts | undefined => (globalThis as { echarts?: Echarts }).echarts;
export async function loadEcharts(): Promise<Echarts> {
  await ensureVendor("echarts");
  const library = echarts();
  if (!library) throw new Error("ECharts is loaded but absent from the page");
  return library;
}
/** Names of the months and days in a chart. */
export const chartLocale = (): string => findLanguage(activeLanguage.value)?.echarts ?? "EN";
