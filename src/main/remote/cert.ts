// A self-signed certificate (X.509 v3, ECDSA P-256) for the phone connection, made without extra libraries.
// Phones show a warning the first time (no public authority vouches for a shop's till), but the
// connection is encrypted, and the fingerprint shown in Settings lets the owner check it's this till.
import crypto from 'node:crypto';

// ---- minimal DER
function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let v = n; v > 0; v >>= 8) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
const tlv = (tag: number, body: Buffer) => Buffer.concat([Buffer.from([tag]), len(body.length), body]);
const seq = (...items: Buffer[]) => tlv(0x30, Buffer.concat(items));
const set = (...items: Buffer[]) => tlv(0x31, Buffer.concat(items));
const ctx = (n: number, body: Buffer) => tlv(0xa0 + n, body);

function oid(dotted: string): Buffer {
  const parts = dotted.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (const p of parts.slice(2)) {
    const stack: number[] = [];
    let v = p;
    do {
      stack.unshift(v & 0x7f);
      v = Math.floor(v / 128);
    } while (v > 0);
    for (let i = 0; i < stack.length - 1; i++) stack[i] |= 0x80;
    out.push(...stack);
  }
  return tlv(0x06, Buffer.from(out));
}
function int(bytes: Buffer): Buffer {
  let b = bytes;
  while (b.length > 1 && b[0] === 0 && !(b[1] & 0x80)) b = b.subarray(1);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
}
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
const bitString = (b: Buffer) => tlv(0x03, Buffer.concat([Buffer.from([0]), b]));
const octets = (b: Buffer) => tlv(0x04, b);
function time(d: Date): Buffer {
  const p = (n: number) => String(n).padStart(2, '0');
  const y = d.getUTCFullYear();
  const body = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  // UTCTime until 2049, GeneralizedTime after (RFC 5280).
  return y < 2050 ? tlv(0x17, Buffer.from(`${String(y).slice(2)}${body}`)) : tlv(0x18, Buffer.from(`${y}${body}`));
}

const ECDSA_SHA256 = seq(oid('1.2.840.10045.4.3.2'));

export interface TlsIdentity {
  key: string;
  cert: string;
  /** SHA-256 of the certificate, as phones and browsers show it. */
  fingerprint: string;
}

/** Makes a key pair and a certificate valid for ten years, naming the shop and the addresses it answers on. */
export function makeSelfSigned(commonName: string, ips: string[], now = new Date()): TlsIdentity {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const name = seq(set(seq(oid('2.5.4.3'), utf8(commonName.slice(0, 64) || 'Clothing POS'))));
  const notAfter = new Date(now.getTime());
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + 10);

  // Subject alternative names: the till's addresses and "localhost".
  const altNames = Buffer.concat([
    tlv(0x82, Buffer.from('localhost')),
    ...ips
      .map((ip) => ip.split('.').map(Number))
      .filter((p) => p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255))
      .map((p) => tlv(0x87, Buffer.from(p))),
  ]);
  const extensions = ctx(
    3,
    seq(
      seq(oid('2.5.29.17'), octets(seq(altNames))),
      // basicConstraints: not a certificate authority.
      seq(oid('2.5.29.19'), tlv(0x01, Buffer.from([0xff])), octets(seq())),
      // extendedKeyUsage: serverAuth.
      seq(oid('2.5.29.37'), octets(seq(oid('1.3.6.1.5.5.7.3.1')))),
    ),
  );

  const tbs = seq(
    ctx(0, int(Buffer.from([2]))),
    int(crypto.randomBytes(16)),
    ECDSA_SHA256,
    name,
    seq(time(now), time(notAfter)),
    name,
    spki,
    extensions,
  );
  const signature = crypto.sign('sha256', tbs, privateKey);
  const der = seq(tbs, ECDSA_SHA256, bitString(signature));

  const cert = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END CERTIFICATE-----\n`;
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    cert,
    fingerprint: new crypto.X509Certificate(cert).fingerprint256,
  };
}
