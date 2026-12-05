import { describe, it, expect } from "vitest";
import { torrentToMagnet } from "../src/lib/torrent";

/** Minimal single-file torrent (announce + sorted info with zeroed pieces). */
const FIXTURE_B64 =
  "ZDg6YW5ub3VuY2UzNTpodHRwOi8vdHJhY2tlci5leGFtcGxlLmNvbS9hbm5vdW5jZTQ6aW5mb2Q2Omxlbmd0aGk0ZTQ6bmFtZTg6dGVzdC50eHQxMjpwaWVjZSBsZW5ndGhpMTYzODRlNjpwaWVjZXMyMDoAAAAAAAAAAAAAAAAAAAAAAAAAAGVl";

const EXPECTED_MAGNET =
  "magnet:?xt=urn:btih:0dcbd154589e7ef57775edafcb7f1f2ef28fed75";

/**
 * Same logical info as FIXTURE but with unsorted keys (name before length).
 * Raw-slice SHA-1 differs from a sorted re-encode (which would match FIXTURE).
 */
const UNSORTED_INFO_B64 =
  "ZDg6YW5ub3VuY2UzNTpodHRwOi8vdHJhY2tlci5leGFtcGxlLmNvbS9hbm5vdW5jZTQ6aW5mb2Q0Om5hbWU4OnRlc3QudHh0NjpsZW5ndGhpNGUxMjpwaWVjZSBsZW5ndGhpMTYzODRlNjpwaWVjZXMyMDoAAAAAAAAAAAAAAAAAAAAAAAAAAGVl";

const UNSORTED_RAW_MAGNET =
  "magnet:?xt=urn:btih:0f9858fcd33e8161c6771a7fec6aac98d781c0f2";

function b64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

describe("torrentToMagnet", () => {
  it("converts fixture torrent bytes to magnet with info-hash", async () => {
    const magnet = await torrentToMagnet(b64ToArrayBuffer(FIXTURE_B64));
    expect(magnet).toBe(EXPECTED_MAGNET);
  });

  it("hashes raw info bytes (unsorted keys ≠ re-encode)", async () => {
    const magnet = await torrentToMagnet(b64ToArrayBuffer(UNSORTED_INFO_B64));
    expect(magnet).toBe(UNSORTED_RAW_MAGNET);
    // Re-encode would have produced the sorted fixture hash instead
    expect(magnet).not.toBe(EXPECTED_MAGNET);
  });

  it("rejects torrent missing info dict", async () => {
    // d8:announce1:xe — root dict without info
    const bytes = new TextEncoder().encode("d8:announce1:xe");
    await expect(torrentToMagnet(bytes.buffer as ArrayBuffer)).rejects.toThrow(/info/i);
  });
});
