import { describe, it, expect } from "vitest";
import { torrentToMagnet } from "../src/lib/torrent";

/** Minimal single-file torrent (announce + info with zeroed pieces). */
const FIXTURE_B64 =
  "ZDg6YW5ub3VuY2UzNTpodHRwOi8vdHJhY2tlci5leGFtcGxlLmNvbS9hbm5vdW5jZTQ6aW5mb2Q2Omxlbmd0aGk0ZTQ6bmFtZTg6dGVzdC50eHQxMjpwaWVjZSBsZW5ndGhpMTYzODRlNjpwaWVjZXMyMDoAAAAAAAAAAAAAAAAAAAAAAAAAAGVl";

const EXPECTED_MAGNET =
  "magnet:?xt=urn:btih:0dcbd154589e7ef57775edafcb7f1f2ef28fed75";

function fixtureBuffer(): ArrayBuffer {
  const binary = atob(FIXTURE_B64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

describe("torrentToMagnet", () => {
  it("converts fixture torrent bytes to magnet with info-hash", async () => {
    const magnet = await torrentToMagnet(fixtureBuffer());
    expect(magnet).toBe(EXPECTED_MAGNET);
  });

  it("rejects torrent missing info dict", async () => {
    // d8:announce1:xe — root dict without info
    const bytes = new TextEncoder().encode("d8:announce1:xe");
    await expect(torrentToMagnet(bytes.buffer as ArrayBuffer)).rejects.toThrow(/info/i);
  });
});
