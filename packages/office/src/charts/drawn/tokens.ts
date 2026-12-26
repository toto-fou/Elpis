// SPDX-License-Identifier: MIT
/** packages/office/src/charts/drawn/tokens.ts — the colours a chart option names, from those of the design it is drawn in. */
import { fromLch, toLch } from "../../design/color";
import type { Hex } from "../../design/color";
import type { Theme } from "../../design/theme";

/** The colours a chart option names, from those of the design. */
export function tokensOf(theme: Theme): Record<string, unknown> {
  const css = (hex: Hex): string => `#${hex}`;
  const [, chroma, hue] = toLch(theme.accent);
  const [paper] = toLch(theme.background);
  const scale = (share: number, tint = hue, most = Math.max(chroma, 0.09)): string => {
    const lightness = theme.dark ? paper + 0.1 + share * 0.52 : 0.965 - share * 0.6;
    return css(fromLch([lightness, most * Math.min(1, 0.12 + share * 1.5), tint]));
  };
  const [, badChroma, badHue] = toLch(theme.negative);
  const first = css(theme.series[0] ?? theme.accent);
  return {
    surface: css(theme.background),
    ink: css(theme.ink),
    ink2: css(theme.inkSoft),
    muted: css(theme.muted),
    grid: css(theme.rule),
    axis: css(theme.quiet),
    track: css(theme.surface),
    up: first,
    down: css(theme.negative),
    neutral: css(theme.muted),
    gain: css(theme.positive),
    loss: css(theme.negative),
    series1: first,
    series1a: css(theme.accentSoft),
    onhi: css(theme.dark ? theme.background : "FFFFFF"),
    onlo: css(theme.ink),
    seq: Array.from({ length: 8 }, (_, i) => scale(i / 7)),
    div: [
      scale(0.8),
      scale(0.35),
      css(theme.surface),
      scale(0.35, badHue, badChroma),
      scale(0.8, badHue, badChroma),
    ],
    palette: theme.series.map(css),
  };
}
