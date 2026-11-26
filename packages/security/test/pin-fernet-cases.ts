export const EDGE_CHARS = [
  "\u0009",
  "\u000a",
  "\u0020",
  "\u001c",
  "\u001f",
  "\u0085",
  "\u00a0",
  "\ufeff",
] as const;

/** A valid urlsafe base64 text of 32 bytes (a Fernet key as the Python era wrote them). */
export const VALID_KEY = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";
export const PASSPHRASE = "correct horse battery staple";

/** Each edge character at the start, at the end and at both ends of each key text. */
export function keyTexts(): { label: string; text: string }[] {
  const out: { label: string; text: string }[] = [];
  for (const [base, name] of [
    [VALID_KEY, "valid key"],
    [PASSPHRASE, "passphrase"],
  ] as const)
    for (const c of EDGE_CHARS) {
      const hex = `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
      out.push({ label: `${name} with ${hex} at the start`, text: c + base });
      out.push({ label: `${name} with ${hex} at the end`, text: base + c });
      out.push({ label: `${name} with ${hex} at both ends`, text: c + base + c });
    }
  out.push({ label: "valid key, plain", text: VALID_KEY }, { label: "passphrase, plain", text: PASSPHRASE });
  return out;
}
