import { createHmac } from "node:crypto";

export const KEY = "pin-service-token";
export const NOW = 1764000000.5;

/** An envelope whose body is the given raw text, signed with KEY (what any key holder may produce). */
export function envelope(body: string | Buffer, key = KEY): string {
  const raw = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  const mac = createHmac("sha256", key).update(raw).digest();
  return `${raw.toString("base64url")}.${mac.toString("base64url")}`;
}

/** Bodies for the verifier: label, raw JSON text, audience asked of verifyClaims (null: not asked). */
export const BODIES: { label: string; body: string; aud: string | null }[] = [
  {
    label: "other key order, integer ts",
    body: '{"ts":1764000000,"username":"hugo","typ":"identite","user_id":7}',
    aud: null,
  },
  { label: "ts float", body: '{"ts":1764000000.5,"username":"hugo","user_id":7}', aud: null },
  { label: "ts numeric string", body: '{"ts":"1764000000.5","username":"hugo","user_id":7}', aud: null },
  {
    label: "ts numeric string with spaces",
    body: '{"ts":" 1764000000.5 ","username":"hugo","user_id":7}',
    aud: null,
  },
  { label: "ts string nan", body: '{"ts":"nan","username":"hugo","user_id":7}', aud: null },
  { label: "ts string inf", body: '{"ts":"inf","username":"hugo","user_id":7}', aud: null },
  { label: "ts string hex", body: '{"ts":"0x10","username":"hugo","user_id":7}', aud: null },
  { label: "ts string empty", body: '{"ts":"","username":"hugo","user_id":7}', aud: null },
  { label: "ts string text", body: '{"ts":"abc","username":"hugo","user_id":7}', aud: null },
  { label: "ts true", body: '{"ts":true,"username":"hugo","user_id":7}', aud: null },
  { label: "ts null", body: '{"ts":null,"username":"hugo","user_id":7}', aud: null },
  { label: "ts missing", body: '{"username":"hugo","user_id":7}', aud: null },
  { label: "ts array", body: '{"ts":[1764000000],"username":"hugo","user_id":7}', aud: null },
  { label: "ts object", body: '{"ts":{},"username":"hugo","user_id":7}', aud: null },
  { label: "ts overflow to Infinity", body: '{"ts":1e999,"username":"hugo","user_id":7}', aud: null },
  {
    label: "ts at the skew edge (+60)",
    body: '{"ts":1764000060.5,"username":"hugo","user_id":7}',
    aud: null,
  },
  { label: "ts past the skew edge", body: '{"ts":1764000060.6,"username":"hugo","user_id":7}', aud: null },
  { label: "ts below the skew edge", body: '{"ts":1763999940.4,"username":"hugo","user_id":7}', aud: null },
  { label: "body is an array", body: "[1,2]", aud: null },
  { label: "body is a string", body: '"x"', aud: null },
  { label: "body is not JSON", body: "{nope", aud: null },
  { label: "other type", body: '{"ts":1764000000.5,"typ":"other","username":"hugo","user_id":7}', aud: null },
  {
    label: "type is not a string",
    body: '{"ts":1764000000.5,"typ":5,"username":"hugo","user_id":7}',
    aud: null,
  },
  {
    label: "audience carried, identity verifier",
    body: '{"ts":1764000000.5,"aud":"elpis-mcp","user_id":7,"username":"hugo"}',
    aud: null,
  },
  { label: "audience matches", body: '{"ts":1764000000.5,"aud":"elpis-mcp","x":1}', aud: "elpis-mcp" },
  { label: "audience differs", body: '{"ts":1764000000.5,"aud":"other","x":1}', aud: "elpis-mcp" },
  { label: "audience missing", body: '{"ts":1764000000.5,"x":1}', aud: "elpis-mcp" },
  { label: "audience is a number", body: '{"ts":1764000000.5,"aud":5,"x":1}', aud: "elpis-mcp" },
  { label: "audience empty asked empty", body: '{"ts":1764000000.5,"aud":"","x":1}', aud: "" },
  {
    label: "audience matches, ts string",
    body: '{"ts":"1764000000.5","aud":"elpis-mcp","x":1}',
    aud: "elpis-mcp",
  },
];
