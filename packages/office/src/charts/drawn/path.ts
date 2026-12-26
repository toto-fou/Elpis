// SPDX-License-Identifier: MIT
/** packages/office/src/charts/drawn/path.ts — the paths of an SVG as moves, lines and curves placed in the drawing: arcs become curves, and a plain rectangle, ellipse or line is told from the others. */
import type { Box } from "../../design/box";

/** A move, a line, a curve or the way back to the start, in the unit of the drawing. */
export type Step = readonly ["M" | "L" | "C" | "Z", ...number[]];
/** The plain geometry of Office a path can stand for. */
export type Geometry = "rect" | "ellipse" | "line" | "free";

export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

export const numbersIn = (text: string): number[] =>
  (text.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/giu) ?? []).map(Number);

/** The transform of an element, after the one of the drawing. */
export function matrixOf(text: string | undefined, [a, b, c, d, e, f]: Matrix): Matrix {
  const [, name, inside = ""] = /(\w+)\(([^)]*)\)/u.exec(text ?? "") ?? [];
  const n = numbersIn(inside);
  const own =
    name === "translate" ? [1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0] : name === "matrix" ? n : [1, 0, 0, 1, 0, 0];
  const [g = 1, h = 0, i = 0, j = 1, k = 0, l = 0] = own;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];
}

/** An arc of ellipse as curves of a quarter turn at most; the points of each curve follow one another. */
function arc(from: readonly [number, number], args: readonly number[]): number[][] {
  const [rx0 = 0, ry0 = 0, tilt = 0, large = 0, sweep = 0, x = 0, y = 0] = args;
  const [cos, sin] = [Math.cos((tilt * Math.PI) / 180), Math.sin((tilt * Math.PI) / 180)];
  const [dx, dy] = [(from[0] - x) / 2, (from[1] - y) / 2];
  const [px, py] = [cos * dx + sin * dy, cos * dy - sin * dx];
  if (!rx0 || !ry0 || (!dx && !dy)) return [[x, y, x, y, x, y]];
  const grown = Math.max(1, Math.hypot(px / rx0, py / ry0));
  const [rx, ry] = [Math.abs(rx0) * grown, Math.abs(ry0) * grown];
  const inside = (px / rx) ** 2 + (py / ry) ** 2;
  const away = Math.sqrt(Math.max(0, 1 / inside - 1)) * (Boolean(large) === Boolean(sweep) ? -1 : 1);
  const [ux, uy] = [(away * rx * py) / ry, (-away * ry * px) / rx];
  const [cx, cy] = [cos * ux - sin * uy + (from[0] + x) / 2, sin * ux + cos * uy + (from[1] + y) / 2];
  const start = Math.atan2((py - uy) / ry, (px - ux) / rx);
  let turn = Math.atan2((-py - uy) / ry, (-px - ux) / rx) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const count = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-3));
  const [step, pull] = [turn / count, (4 / 3) * Math.tan(turn / count / 4)];
  const at = (u: number, v: number): [number, number] => [
    cx + cos * rx * u - sin * ry * v,
    cy + sin * rx * u + cos * ry * v,
  ];
  return Array.from({ length: count }, (_, i) => {
    const [a, b] = [start + i * step, start + (i + 1) * step];
    return [
      ...at(Math.cos(a) - pull * Math.sin(a), Math.sin(a) + pull * Math.cos(a)),
      ...at(Math.cos(b) + pull * Math.sin(b), Math.sin(b) - pull * Math.cos(b)),
      ...at(Math.cos(b), Math.sin(b)),
    ];
  });
}

/** How many numbers each command of a path takes. */
const TAKES: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, Q: 4, A: 7, Z: 0 };

/** The path of an element, its points placed in the drawing. */
export function stepsOf(path: string, [a, b, c, d, e, f]: Matrix): Step[] {
  const steps: Step[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  const push = (name: "M" | "L" | "C", points: readonly number[]): void => {
    const placed = points.map((v, i) =>
      i % 2 === 0 ? a * v + c * (points[i + 1] ?? 0) + e : b * (points[i - 1] ?? 0) + d * v + f,
    );
    steps.push([name, ...placed]);
    [x = 0, y = 0] = points.slice(-2);
  };
  for (const [, letter = "", rest = ""] of path.matchAll(/([achlmqvz])([^achlmqvz]*)/giu)) {
    const name = letter.toUpperCase();
    const takes = TAKES[name] ?? 0;
    const given = numbersIn(rest);
    if (name === "Z") {
      steps.push(["Z"]);
      [x, y] = [startX, startY];
    }
    for (let i = 0; takes > 0 && i + takes <= given.length; i += takes) {
      const isRelative = letter !== name;
      const args = given.slice(i, i + takes).map((v, j) => {
        if (!isRelative || (name === "A" && j < 5)) return v;
        const isDown = name === "V" || (name === "A" ? j === 6 : name !== "H" && j % 2 === 1);
        return v + (isDown ? y : x);
      });
      const [p = 0, q = 0, r = 0, s = 0] = args;
      if (name === "M") {
        push(i === 0 ? "M" : "L", args);
        if (i === 0) [startX, startY] = [x, y];
      } else if (name === "H") push("L", [p, y]);
      else if (name === "V") push("L", [x, p]);
      else if (name === "A") for (const curve of arc([x, y], args)) push("C", curve);
      else if (name === "Q") {
        const near = [
          x + (2 / 3) * (p - x),
          y + (2 / 3) * (q - y),
          r + (2 / 3) * (p - r),
          s + (2 / 3) * (q - s),
        ];
        push("C", [...near, r, s]);
      } else push(name as "L" | "C", args);
    }
  }
  return steps;
}

/** The box around points given x then y. */
export function boxAround(steps: readonly Step[]): Box {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [, ...points] of steps)
    for (let i = 0; i + 1 < points.length; i += 2) {
      const [x = 0, y = 0] = [points[i], points[i + 1]];
      [left, right] = [Math.min(left, x), Math.max(right, x)];
      [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
    }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The plain geometry a path stands for: someone can then change it in Office as they would their own. */
export function shapeOf(steps: readonly Step[], { x, y, width, height }: Box): Geometry {
  const drawn = steps.filter(([name]) => name !== "Z");
  const isAt = (v: number, a: number, b: number): boolean => Math.abs(v - a) < 0.02 || Math.abs(v - b) < 0.02;
  if (drawn.length === 2 && drawn[1]?.[0] === "L") return "line";
  const isRound = drawn.length === 5 && drawn.slice(1).every(([name]) => name === "C");
  const isOnSides = drawn.every((step) => {
    const [px = 0, py = 0] = (step.slice(1) as number[]).slice(-2);
    if (!isRound) return isAt(px, x, x + width) && isAt(py, y, y + height);
    return Math.abs(Math.hypot((px - x) / width - 0.5, (py - y) / height - 0.5) - 0.5) < 0.01;
  });
  if (isRound && isOnSides) return "ellipse";
  const isSquare = drawn.length >= 4 && drawn.length <= 5 && drawn.slice(1).every(([name]) => name === "L");
  return isSquare && isOnSides && steps.length > 4 ? "rect" : "free";
}
