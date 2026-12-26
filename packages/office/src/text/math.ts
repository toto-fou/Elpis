// SPDX-License-Identifier: MIT
/** packages/office/src/text/math.ts — a formula in LaTeX as runs of text: its signs, its letters in italic, what stands above and below. */
import type { Run } from "./inline";

const pairs = (text: string): Record<string, string> =>
  Object.fromEntries(text.split(" ").map((pair) => pair.split(":") as [string, string]));

const SIGNS = pairs(
  "alpha:α beta:β gamma:γ delta:δ epsilon:ε varepsilon:ε zeta:ζ eta:η theta:θ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ " +
    "pi:π rho:ρ sigma:σ tau:τ phi:φ varphi:φ chi:χ psi:ψ omega:ω Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ " +
    "Phi:Φ Psi:Ψ Omega:Ω times:× cdot:· div:÷ pm:± mp:∓ leq:≤ le:≤ geq:≥ ge:≥ neq:≠ ne:≠ approx:≈ equiv:≡ sim:∼ " +
    "propto:∝ infty:∞ sum:∑ prod:∏ int:∫ partial:∂ nabla:∇ to:→ rightarrow:→ leftarrow:← Rightarrow:⇒ " +
    "Leftrightarrow:⇔ in:∈ notin:∉ forall:∀ exists:∃ cup:∪ cap:∩ subset:⊂ ldots:… cdots:… dots:… degree:° circ:° " +
    "sin:sin cos:cos tan:tan log:log ln:ln exp:exp min:min max:max lim:lim",
);
/** Commands that only say how what they hold looks, and those that hold nothing. */
const LOOKS = /^(?:mathbf|mathit|operatorname|displaystyle|left|right|big|Big)$/u;
const SPACES = /^(?:quad|qquad|[,;: ])$/u;

/** The runs of a formula; null when it holds a command that is not known, or a brace alone. `isRaised`: it stands above or below a line. */
export function readMath(source: string, isRaised = false): Run[] | null {
  const tokens = source.match(/\\[a-z]+|\\[^]|[^]/giu) ?? [];
  const runs: Run[] = [];
  let at = 0;
  const count = (sign: string): number => tokens.filter((token) => token === sign).length;
  let isKnown = count("{") === count("}");
  const add = (text: string, look: Omit<Run, "text">): void => {
    runs.push({ ...look, ...(/^[a-zα-ω]$/iu.test(text) ? { italic: true } : {}), text });
  };
  /** What a command or a sign is about: a group, or the sign that follows. */
  const held = (): string[] => {
    while (tokens[at] === " ") at += 1;
    const start = at;
    let depth = 0;
    do {
      if (tokens[at] === "{") depth += 1;
      if (tokens[at] === "}") depth -= 1;
      at += 1;
    } while (depth > 0 && at < tokens.length);
    return tokens.slice(start, at);
  };
  const within = (part: readonly string[], look: Omit<Run, "text">): void => {
    const inside = readMath(
      (part[0] === "{" ? part.slice(1, -1) : part).join(""),
      isRaised || look.raised !== undefined,
    );
    if (inside === null) isKnown = false;
    else runs.push(...inside.map((run) => ({ ...run, ...look })));
  };
  /** A part of a fraction or of a root, in brackets when it is more than one term. */
  const bracketed = (part: readonly string[]): void => {
    const isLong = /[+\-=/ ]|\\frac/u.test(part.slice(1, -1).join("").trim());
    if (isLong) add("(", {});
    within(part, {});
    if (isLong) add(")", {});
  };
  while (at < tokens.length) {
    const token = tokens[at] ?? "";
    at += 1;
    const name = token.slice(1);
    if ((token === "^" || token === "_") && isRaised) {
      // Nothing stands higher than what is above a line: the power of a power keeps its sign.
      add(token, {});
      bracketed(held());
    } else if (token === "^" || token === "_") within(held(), { raised: token === "^" ? "super" : "sub" });
    else if (token === "{" || token === "}") continue;
    else if (!token.startsWith("\\")) add(token, {});
    else if (name === "frac" || name === "dfrac" || name === "tfrac") {
      bracketed(held());
      add("/", {});
      bracketed(held());
    } else if (name === "sqrt") {
      add("√", {});
      bracketed(held());
    } else if (name === "text" || name === "mathrm")
      add(
        held()
          .join("")
          .replace(/^\{|\}$/gu, ""),
        {},
      );
    else if (SPACES.test(name)) add(" ", {});
    else if (Object.hasOwn(SIGNS, name)) add(SIGNS[name] ?? "", {});
    else if (/^[%$&#_{}|]$/u.test(name)) add(name, {});
    else if (name !== "!" && !LOOKS.test(name)) isKnown = false;
  }
  return isKnown ? runs : null;
}
