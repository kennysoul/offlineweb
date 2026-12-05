import { describe, it, expect } from "vitest";
import { parseCookieText } from "../src/lib/cookies-115";

describe("parseCookieText", () => {
  it("parses Cookie: header line", () => {
    const text = [
      "Host: 115.com",
      "Cookie: UID=12345_A1_999; CID=abc; SEID=xyz; KID=kid1",
      "Accept: */*",
    ].join("\n");
    const parsed = parseCookieText(text);
    expect(parsed.UID).toBe("12345_A1_999");
    expect(parsed.CID).toBe("abc");
    expect(parsed.SEID).toBe("xyz");
    expect(parsed.KID).toBe("kid1");
  });

  it("parses JSON array of name/value cookies", () => {
    const text = JSON.stringify([
      { name: "UID", value: "99_D1_1" },
      { name: "CID", value: "cidval" },
      { name: "SEID", value: "seidval" },
    ]);
    const parsed = parseCookieText(text);
    expect(parsed.UID).toBe("99_D1_1");
    expect(parsed.CID).toBe("cidval");
    expect(parsed.SEID).toBe("seidval");
  });

  it("parses simple k=v pairs", () => {
    const parsed = parseCookieText("UID=1; CID=2; SEID=3");
    expect(parsed).toEqual({ UID: "1", CID: "2", SEID: "3" });
  });

  it("parses JSON name-value object", () => {
    const parsed = parseCookieText(
      JSON.stringify({ UID: "u", CID: "c", SEID: "s" })
    );
    expect(parsed.UID).toBe("u");
    expect(parsed.CID).toBe("c");
    expect(parsed.SEID).toBe("s");
  });
});
