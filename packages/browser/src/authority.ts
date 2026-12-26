// SPDX-License-Identifier: MIT
/** packages/browser/src/authority.ts — authority of the instance for the browser's secret relay (ECDSA P-256, node:crypto only): 0600 key outside the sandboxes, leaf certificates signed per host on demand; hand-written DER (minimal X.509 v3). */
import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
  X509Certificate,
} from "node:crypto";
import type { KeyObject } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { isIP } from "node:net";
import path from "node:path";
import { createSecureContext } from "node:tls";
import type { SecureContext } from "node:tls";

import { groupeDonnees, journalDe, warnThrottled } from "@elpis/common";
import { inUserDb } from "@elpis/config";
import { viaFd } from "@elpis/security";

// ── DER ──────────────────────────────────────────────────────────────

function length(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (label: number, content: Buffer): Buffer =>
  Buffer.concat([Buffer.from([label]), length(content.length), content]);
const seq = (...e: Buffer[]): Buffer => tlv(0x30, Buffer.concat(e));
const set = (...e: Buffer[]): Buffer => tlv(0x31, Buffer.concat(e));
/** Positive DER INTEGER in its shortest form: leading zeros removed (a strict parser refuses padding), one put back before a sign bit. */
const integer = (b: Buffer): Buffer => {
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  const v = b.subarray(i);
  return tlv(0x02, (v[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), v]) : v);
};
const bytes = (b: Buffer): Buffer => tlv(0x04, b);
const bits = (b: Buffer, unused = 0): Buffer => tlv(0x03, Buffer.concat([Buffer.from([unused]), b]));
const explicit = (n: number, b: Buffer): Buffer => tlv(0xa0 + n, b);
const asnTrue = tlv(0x01, Buffer.from([0xff]));

function oid(text: string): Buffer {
  const p = text.split(".").map(Number);
  const output: number[] = [40 * (p[0] ?? 0) + (p[1] ?? 0)];
  for (const n of p.slice(2)) {
    const group: number[] = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) group.unshift(0x80 | (v & 0x7f));
    output.push(...group);
  }
  return tlv(0x06, Buffer.from(output));
}

function time(d: Date): Buffer {
  const z = (n: number, l = 2): string => String(n).padStart(l, "0");
  const t = `${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}${z(d.getUTCSeconds())}Z`;
  const an = d.getUTCFullYear();
  return an < 2050
    ? tlv(0x17, Buffer.from(`${z(an % 100)}${t}`, "ascii"))
    : tlv(0x18, Buffer.from(`${z(an, 4)}${t}`, "ascii"));
}

const name = (cn: string): Buffer =>
  seq(
    set(seq(oid("2.5.4.10"), tlv(0x0c, Buffer.from("Elpis", "utf8")))),
    set(seq(oid("2.5.4.3"), tlv(0x0c, Buffer.from(cn, "utf8")))),
  );
const extension = (id: string, value: Buffer, critical = false): Buffer =>
  critical ? seq(oid(id), asnTrue, bytes(value)) : seq(oid(id), bytes(value));
const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));

/** Element `i` of a DER SEQUENCE (`[start, end]` of the whole TLV). */
function children(der: Buffer, start = 0): [number, number][] {
  const lire = (o: number): [number, number, number] => {
    let l = der[o + 1] ?? 0;
    let head = 2;
    if (l & 0x80) {
      const n = l & 0x7f;
      l = 0;
      for (let i = 0; i < n; i++) l = l * 256 + (der[o + 2 + i] ?? 0);
      head = 2 + n;
    }
    return [o, o + head, o + head + l];
  };
  const [, content, fin] = lire(start);
  const output: [number, number][] = [];
  for (let o = content; o < fin;) {
    const [, , f] = lire(o);
    output.push([o, f]);
    o = f;
  }
  return output;
}

/** Content of a DER TLV `[start, end]` (header removed). */
function tlvContent(der: Buffer, [start, fin]: [number, number]): Buffer {
  const l = der[start + 1] ?? 0;
  return der.subarray(start + (l & 0x80 ? 2 + (l & 0x7f) : 2), fin);
}

/** Key identifier (SHA-1 of the public key bits, RFC 5280 §4.2.1.2). */
function keyId(spki: Buffer): Buffer {
  const key = children(spki)[1];
  if (key === undefined) throw new Error("SPKI unreadable");
  return createHash("sha1").update(tlvContent(spki, key).subarray(1)).digest();
}

function certificate(o: {
  issuer: Buffer;
  subject: Buffer;
  spki: Buffer;
  days: number;
  extensions: Buffer[];
  signingKey: KeyObject;
}): string {
  const start = new Date(Date.now() - 3600_000);
  const fin = new Date(start.getTime() + o.days * 86400_000);
  const series = randomBytes(16);
  series[0] = (series[0] ?? 0) & 0x7f;
  const tbs = seq(
    explicit(0, integer(Buffer.from([2]))),
    integer(series),
    ECDSA_SHA256,
    o.issuer,
    seq(time(start), time(fin)),
    o.subject,
    o.spki,
    explicit(3, seq(...o.extensions)),
  );
  const signature = sign("sha256", tbs, o.signingKey);
  const der = seq(tbs, ECDSA_SHA256, bits(signature));
  return `-----BEGIN CERTIFICATE-----\n${der
    .toString("base64")
    .replace(/(.{64})/gu, "$1\n")
    .trimEnd()}\n-----END CERTIFICATE-----\n`;
}

// ── Authority ────────────────────────────────────────────────────────

/** Loaded authority: certificate (PEM), private key (never off the host), subject and key identifier to sign the leaves, expiry (ms). */
export interface Authority {
  readonly certPem: string;
  readonly key: KeyObject;
  readonly subject: Buffer;
  readonly keyId: Buffer;
  readonly empreinte: string;
  readonly echeance: number;
}

/** Validity of the authority and its renewal: a shorter authority limits how long a stolen key lasts (no name constraints possible, the origins of secrets keep changing). */
export const authoritySettings = {
  /** Validity of a created authority (days). */
  days: 365,
  /** Renewed at load time when less than this remains (days). */
  renewBeforeDays: 30,
};

/** True when the authority nears its term at `now` (renewal due). */
export function authorityNeedsRenewal(a: Pick<Authority, "echeance">, now = Date.now()): boolean {
  return a.echeance - now < authoritySettings.renewBeforeDays * 86400_000;
}

/** Expiry (ms) of a PEM certificate, 0 when unreadable. */
function expiryOf(pem: string): number {
  try {
    return Date.parse(new X509Certificate(pem).validTo) || 0;
  } catch (e) {
    warnThrottled("[browser-relay] certificate expiry unreadable, treated as expired", e);
    return 0;
  }
}

/** Folder of the authority: `ELPIS_BROWSER_CA_DIR`, else `<data>/user_db/browser-relay-ca`. */
export function authorityDir(): string {
  return (process.env["ELPIS_BROWSER_CA_DIR"] ?? "").trim() || inUserDb("browser-relay-ca");
}

/** Authority folder opened without following a link; one account per service: this host's only, no group or other rights, else detail in the log and refusal. */
function openAuthorityDir(folder: string): number {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const fd = openSync(folder, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  const st = fstatSync(fd);
  if (groupeDonnees() === null || (st.uid === process.geteuid?.() && (st.mode & 0o077) === 0)) return fd;
  closeSync(fd);
  journalDe("navigateur").warn(
    `[browser] relay authority ${folder} refused: it must be a folder of the tool host, closed to ` +
      `the other accounts (uid ${st.uid}, mode ${(st.mode & 0o7777).toString(8)}): run sudo ./elpis ` +
      "service install again",
  );
  throw new Error(`${folder}: browser relay authority refused`);
}

/** Authority of `folder` (`ca.key` 0600, `ca.crt`, read and written through the folder's descriptor), created at the first call (ECDSA P-256 key, `authoritySettings.days`) and recreated when its term nears (`renewBeforeDays`); deleting it then restarting the tool host renews it too. */
export function loadAuthority(folder: string = authorityDir(), now = Date.now()): Authority {
  const fd = openAuthorityDir(folder);
  try {
    return loadInto(viaFd(fd), folder, now);
  } finally {
    closeSync(fd);
  }
}

/** `loadAuthority` in the folder `d` (seen through its descriptor), `folder` for the messages. */
function loadInto(d: string, folder: string, now: number): Authority {
  const keyFile = path.join(d, "ca.key");
  const fCert = path.join(d, "ca.crt");
  const expired =
    existsSync(fCert) && authorityNeedsRenewal({ echeance: expiryOf(readFileSync(fCert, "utf8")) }, now);
  if (!existsSync(keyFile) || !existsSync(fCert) || expired) {
    chmodSync(d, 0o700);
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const spki = publicKey.export({ type: "spki", format: "der" });
    const subject = name(`Elpis browser relay CA ${randomBytes(4).toString("hex")}`);
    const pem = certificate({
      issuer: subject,
      subject,
      spki,
      days: authoritySettings.days,
      signingKey: privateKey,
      extensions: [
        extension("2.5.29.19", seq(asnTrue, integer(Buffer.from([0]))), true),
        extension("2.5.29.15", bits(Buffer.from([0x06]), 1), true),
        extension("2.5.29.14", bytes(keyId(spki))),
      ],
    });
    const tmp = `${keyFile}.${process.pid}.tmp`;
    writeFileSync(tmp, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    const tmpCert = `${fCert}.${process.pid}.tmp`;
    writeFileSync(tmpCert, pem, { mode: 0o644 });
    renameSync(tmp, keyFile);
    renameSync(tmpCert, fCert);
  }
  const certPem = readFileSync(fCert, "utf8");
  const x = new X509Certificate(certPem);
  const key = createPrivateKey(readFileSync(keyFile));
  if (!x.checkPrivateKey(key)) throw new Error(`${folder}: ca.key does not match ca.crt`);
  const tbs = children(x.raw)[0];
  const fields = tbs === undefined ? [] : children(x.raw, tbs[0]);
  const s = fields[5];
  if (s === undefined) throw new Error(`${folder}/ca.crt: unreadable certificate`);
  return {
    certPem,
    key,
    subject: x.raw.subarray(s[0], s[1]),
    keyId: keyId(x.publicKey.export({ type: "spki", format: "der" })),
    empreinte: x.fingerprint256,
    echeance: Date.parse(x.validTo) || 0,
  };
}

/** Leaves signed by an authority, per host (DNS name or IP), one key for all, renewed before their expiry (30 days). */
export class LeafCertificates {
  private readonly key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  private readonly cache = new Map<string, { ctx: SecureContext; until: number }>();

  private readonly authority: Authority;

  constructor(authority: Authority) {
    this.authority = authority;
  }

  /** TLS context of the relay for `host` (leaf certificate then the authority's). */
  contexte(host: string): SecureContext {
    const h = host.toLowerCase().replace(/^\[|\]$/gu, "");
    const known = this.cache.get(h);
    if (known !== undefined && known.until > Date.now()) return known.ctx;
    const spki = this.key.publicKey.export({ type: "spki", format: "der" });
    const v = isIP(h);
    const san =
      v === 0
        ? tlv(0x82, Buffer.from(h, "ascii"))
        : tlv(0x87, v === 4 ? Buffer.from(h.split(".").map(Number)) : Buffer.from(new X509Ipv6(h).bytes()));
    const pem = certificate({
      issuer: this.authority.subject,
      subject: name(h),
      spki,
      days: 30,
      signingKey: this.authority.key,
      extensions: [
        extension("2.5.29.19", seq(), true),
        extension("2.5.29.15", bits(Buffer.from([0x80]), 7), true),
        extension("2.5.29.37", seq(oid("1.3.6.1.5.5.7.3.1"))),
        extension("2.5.29.17", seq(san)),
        extension("2.5.29.35", seq(tlv(0x80, this.authority.keyId))),
        extension("2.5.29.14", bytes(keyId(spki))),
      ],
    });
    const ctx = createSecureContext({
      key: this.key.privateKey.export({ type: "pkcs8", format: "pem" }),
      cert: pem + this.authority.certPem,
    });
    if (this.cache.size > 512) this.cache.clear();
    this.cache.set(h, { ctx, until: Date.now() + 20 * 86400_000 });
    return ctx;
  }
}

/** Bytes of a textual IPv6 address. */
class X509Ipv6 {
  private readonly texte: string;

  constructor(text: string) {
    this.texte = text;
  }

  bytes(): number[] {
    const [head = "", queue] = this.texte.includes("::") ? this.texte.split("::") : [this.texte, null];
    const a = head ? head.split(":") : [];
    const b = queue ? queue.split(":") : [];
    const groups = [...a, ...Array<string>(8 - a.length - b.length).fill("0"), ...b].map((x) =>
      parseInt(x || "0", 16),
    );
    return groups.flatMap((g) => [g >> 8, g & 0xff]);
  }
}
