// SPDX-License-Identifier: MIT
/** apps/frontend/src/utils/helpers-json.ts — incremental decoding of the JSON arguments of a tool call while it streams. */

type JsonScalar =
  | { type: "string"; value: string; endIdx: number }
  | { type: "number"; value: number; endIdx: number }
  | { type: "bool"; value: boolean; endIdx: number }
  | { type: "null"; value: null; endIdx: number };

export interface StringFieldState {
  complete?: boolean;
  valueStart?: number;
  cursor?: number;
}

export interface FieldSlice {
  chunk: string;
  complete: boolean;
  found: boolean;
}

const ESCAPES: Readonly<Record<string, string>> = {
  n: "\n",
  t: "\t",
  r: "\r",
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
};

export function makeToolStreamKey(
  chatId?: string | null,
  iter?: number | null,
  index?: number | null,
): string {
  return `${chatId || "local"}:${iter || 0}:${index || 0}`;
}

export function reEsc(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Decodes the escape at `i`; null if the buffer is cut in the middle. */
function decodeEscape(buf: string, i: number): { text: string; next: number } | null {
  if (i + 1 >= buf.length) return null;
  const nx = buf.charAt(i + 1);
  if (nx === "u") {
    if (i + 6 > buf.length) return null;
    const code = parseInt(buf.substring(i + 2, i + 6), 16);
    return { text: Number.isNaN(code) ? "" : String.fromCharCode(code), next: i + 6 };
  }
  return { text: ESCAPES[nx] ?? nx, next: i + 2 };
}

/** JSON scalar of a field, only once it has fully arrived; undefined otherwise. */
export function extractJsonScalar(buf: string, fieldName: string): JsonScalar | undefined {
  const m = new RegExp('"' + reEsc(fieldName) + '"\\s*:\\s*').exec(buf);
  if (!m) return undefined;
  const start = m.index + m[0].length;
  if (start >= buf.length) return undefined;
  const first = buf.charAt(start);
  if (first === '"') {
    let i = start + 1;
    let out = "";
    while (i < buf.length) {
      const c = buf.charAt(i);
      if (c === "\\") {
        const esc = decodeEscape(buf, i);
        if (!esc) return undefined;
        out += esc.text;
        i = esc.next;
      } else if (c === '"') {
        return { type: "string", value: out, endIdx: i + 1 };
      } else {
        out += c;
        i++;
      }
    }
    return undefined;
  }
  if (first === "-" || (first >= "0" && first <= "9")) {
    let i = start;
    if (buf.charAt(i) === "-") i++;
    while (i < buf.length && /[0-9.eE+-]/.test(buf.charAt(i))) i++;
    if (i >= buf.length) return undefined;
    if (/[\s,}\]]/.test(buf.charAt(i))) {
      return { type: "number", value: parseFloat(buf.substring(start, i)), endIdx: i };
    }
    return undefined;
  }
  if (buf.startsWith("true", start)) return { type: "bool", value: true, endIdx: start + 4 };
  if (buf.startsWith("false", start)) return { type: "bool", value: false, endIdx: start + 5 };
  if (buf.startsWith("null", start)) return { type: "null", value: null, endIdx: start + 4 };
  return undefined;
}

/** Consumes the characters of a string field from the cursor of `state` (mutated) and returns the decoded slice. */
export function pullJsonStringField(buf: string, fieldName: string, state: StringFieldState): FieldSlice {
  if (state.complete) return { chunk: "", complete: true, found: true };
  if (state.valueStart === undefined) {
    const m = new RegExp('"' + reEsc(fieldName) + '"\\s*:\\s*"').exec(buf);
    if (!m) return { chunk: "", complete: false, found: false };
    state.valueStart = m.index + m[0].length;
    state.cursor = state.valueStart;
  }
  let out = "";
  let i = state.cursor ?? state.valueStart;
  while (i < buf.length) {
    const c = buf.charAt(i);
    if (c === "\\") {
      const esc = decodeEscape(buf, i);
      if (!esc) break;
      out += esc.text;
      i = esc.next;
    } else if (c === '"') {
      state.complete = true;
      state.cursor = i + 1;
      return { chunk: out, complete: true, found: true };
    } else {
      out += c;
      i++;
    }
  }
  state.cursor = i;
  return { chunk: out, complete: false, found: true };
}

/** Historical factory `setupChatHelpersJson()`: the four helpers under their old names. */
export function setupChatHelpersJson() {
  return {
    _makeToolStreamKey: makeToolStreamKey,
    _reEsc: reEsc,
    _extractJsonScalar: extractJsonScalar,
    _pullJsonStringField: pullJsonStringField,
  };
}
