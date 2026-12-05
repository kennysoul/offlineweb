type BValue = number | Uint8Array | BValue[] | BDict;
type BDict = { [key: string]: BValue };

class BencodeReader {
  private readonly buf: Uint8Array;
  private i = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  read(): BValue {
    if (this.i >= this.buf.length) throw new Error("Unexpected end of bencode");
    const c = this.buf[this.i];
    if (c === 0x69) return this.readInt(); // i
    if (c === 0x6c) return this.readList(); // l
    if (c === 0x64) return this.readDict(); // d
    if (c >= 0x30 && c <= 0x39) return this.readBytes();
    throw new Error(`Invalid bencode at ${this.i}`);
  }

  private readInt(): number {
    this.i++; // skip 'i'
    const start = this.i;
    while (this.i < this.buf.length && this.buf[this.i] !== 0x65) this.i++;
    if (this.i >= this.buf.length) throw new Error("Unterminated integer");
    const n = Number(new TextDecoder().decode(this.buf.subarray(start, this.i)));
    if (!Number.isInteger(n)) throw new Error("Invalid integer");
    this.i++; // skip 'e'
    return n;
  }

  private readBytes(): Uint8Array {
    const start = this.i;
    while (this.i < this.buf.length && this.buf[this.i] !== 0x3a) this.i++;
    if (this.i >= this.buf.length) throw new Error("Unterminated string length");
    const len = Number(new TextDecoder().decode(this.buf.subarray(start, this.i)));
    if (!Number.isInteger(len) || len < 0) throw new Error("Invalid string length");
    this.i++; // skip ':'
    const end = this.i + len;
    if (end > this.buf.length) throw new Error("String exceeds buffer");
    const bytes = this.buf.subarray(this.i, end);
    this.i = end;
    return bytes;
  }

  private readList(): BValue[] {
    this.i++; // skip 'l'
    const list: BValue[] = [];
    while (this.i < this.buf.length && this.buf[this.i] !== 0x65) {
      list.push(this.read());
    }
    if (this.i >= this.buf.length) throw new Error("Unterminated list");
    this.i++; // skip 'e'
    return list;
  }

  private readDict(): BDict {
    this.i++; // skip 'd'
    const dict: BDict = {};
    while (this.i < this.buf.length && this.buf[this.i] !== 0x65) {
      const keyBytes = this.readBytes();
      const key = new TextDecoder().decode(keyBytes);
      dict[key] = this.read();
    }
    if (this.i >= this.buf.length) throw new Error("Unterminated dict");
    this.i++; // skip 'e'
    return dict;
  }
}

function encode(val: BValue): Uint8Array {
  if (typeof val === "number") {
    return new TextEncoder().encode(`i${val}e`);
  }
  if (val instanceof Uint8Array) {
    const prefix = new TextEncoder().encode(`${val.length}:`);
    const out = new Uint8Array(prefix.length + val.length);
    out.set(prefix, 0);
    out.set(val, prefix.length);
    return out;
  }
  if (Array.isArray(val)) {
    const parts: Uint8Array[] = [new TextEncoder().encode("l")];
    for (const item of val) parts.push(encode(item));
    parts.push(new TextEncoder().encode("e"));
    return concat(parts);
  }
  const keys = Object.keys(val).sort();
  const parts: Uint8Array[] = [new TextEncoder().encode("d")];
  for (const k of keys) {
    parts.push(encode(new TextEncoder().encode(k)));
    parts.push(encode(val[k]));
  }
  parts.push(new TextEncoder().encode("e"));
  return concat(parts);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Decode torrent bytes, re-encode the info dict, SHA-1 → magnet info-hash.
 * Does not upload to 115.
 */
export async function torrentToMagnet(buf: ArrayBuffer): Promise<string> {
  const root = new BencodeReader(new Uint8Array(buf)).read();
  if (typeof root !== "object" || root === null || Array.isArray(root) || root instanceof Uint8Array) {
    throw new Error("Torrent root must be a dict");
  }
  const info = (root as BDict).info;
  if (
    info === undefined ||
    typeof info !== "object" ||
    info === null ||
    Array.isArray(info) ||
    info instanceof Uint8Array
  ) {
    throw new Error("Torrent missing info dict");
  }
  const infoBytes = encode(info as BDict);
  const hash = await crypto.subtle.digest("SHA-1", infoBytes);
  return `magnet:?xt=urn:btih:${toHex(hash)}`;
}
