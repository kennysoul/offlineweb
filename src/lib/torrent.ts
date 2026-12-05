/** Minimal bencode scanner: locate raw `info` value bytes (BEP3 info-hash). */
class BencodeReader {
  readonly buf: Uint8Array;
  i = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  /** Skip one complete bencode value; advances `i`. */
  skipValue(): void {
    if (this.i >= this.buf.length) throw new Error("Unexpected end of bencode");
    const c = this.buf[this.i];
    if (c === 0x69) {
      // integer: i…e
      this.i++;
      while (this.i < this.buf.length && this.buf[this.i] !== 0x65) this.i++;
      if (this.i >= this.buf.length) throw new Error("Unterminated integer");
      this.i++;
      return;
    }
    if (c === 0x6c) {
      // list: l…e
      this.i++;
      while (this.i < this.buf.length && this.buf[this.i] !== 0x65) this.skipValue();
      if (this.i >= this.buf.length) throw new Error("Unterminated list");
      this.i++;
      return;
    }
    if (c === 0x64) {
      // dict: d…e
      this.i++;
      while (this.i < this.buf.length && this.buf[this.i] !== 0x65) {
        this.readBytes();
        this.skipValue();
      }
      if (this.i >= this.buf.length) throw new Error("Unterminated dict");
      this.i++;
      return;
    }
    if (c >= 0x30 && c <= 0x39) {
      this.readBytes();
      return;
    }
    throw new Error(`Invalid bencode at ${this.i}`);
  }

  readBytes(): Uint8Array {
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
}

function toHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Walk root dict; return raw byte range of the `info` value (inclusive start, exclusive end). */
function findInfoRawSlice(buf: Uint8Array): Uint8Array {
  if (buf.length === 0 || buf[0] !== 0x64) {
    throw new Error("Torrent root must be a dict");
  }
  const r = new BencodeReader(buf);
  r.i++; // enter root 'd'

  let infoStart = -1;
  let infoEnd = -1;

  while (r.i < buf.length && buf[r.i] !== 0x65) {
    const key = new TextDecoder().decode(r.readBytes());
    const start = r.i;
    r.skipValue();
    const end = r.i;
    if (key === "info") {
      if (buf[start] !== 0x64) throw new Error("Torrent missing info dict");
      infoStart = start;
      infoEnd = end;
    }
  }

  if (infoStart < 0) throw new Error("Torrent missing info dict");
  return buf.subarray(infoStart, infoEnd);
}

/**
 * SHA-1 the raw `info` dict bytes in a torrent (BEP3) → magnet info-hash.
 * Does not re-encode; does not upload to 115.
 */
export async function torrentToMagnet(buf: ArrayBuffer): Promise<string> {
  const infoBytes = findInfoRawSlice(new Uint8Array(buf));
  const hash = await crypto.subtle.digest("SHA-1", infoBytes);
  return `magnet:?xt=urn:btih:${toHex(hash)}`;
}
