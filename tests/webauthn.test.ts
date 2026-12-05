import { describe, it, expect } from "vitest";
import { encodeCBOR } from "@levischuck/tiny-cbor";
import {
  b64urlDecode,
  b64urlEncode,
  verifyAuthentication,
  registrationOptionsJSON,
  type AuthenticationResponseJSON,
} from "../src/lib/webauthn";

const RP_ID = "offline.example.com";
const ORIGIN = "https://offline.example.com";

async function sha256(data: BufferSource): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

/** Build COSE EC2 P-256 public key bytes from a CryptoKey. */
async function cosePublicKeyFromCryptoKey(pub: CryptoKey): Promise<Uint8Array> {
  const jwk = (await crypto.subtle.exportKey("jwk", pub)) as JsonWebKey;
  if (!jwk.x || !jwk.y) throw new Error("missing jwk xy");
  const map = new Map<number, number | Uint8Array>([
    [1, 2], // kty: EC2
    [3, -7], // alg: ES256
    [-1, 1], // crv: P-256
    [-2, b64urlDecode(jwk.x)],
    [-3, b64urlDecode(jwk.y)],
  ]);
  return encodeCBOR(map);
}

function buildAuthData(rpIdHash: Uint8Array, signCount: number): Uint8Array {
  const out = new Uint8Array(37);
  out.set(rpIdHash, 0);
  out[32] = 0x01; // UP
  new DataView(out.buffer).setUint32(33, signCount);
  return out;
}

async function buildAssertion(opts: {
  privateKey: CryptoKey;
  publicKeyCoseB64: string;
  challenge: string;
  signCount: number;
  credentialId: string;
  corruptSig?: boolean;
}): Promise<{
  response: AuthenticationResponseJSON;
  credentialPublicKey: string;
}> {
  const clientData = {
    type: "webauthn.get",
    challenge: opts.challenge,
    origin: ORIGIN,
  };
  const clientDataJSON = b64urlEncode(
    new TextEncoder().encode(JSON.stringify(clientData))
  );
  const rpIdHash = await sha256(new TextEncoder().encode(RP_ID));
  const authData = buildAuthData(rpIdHash, opts.signCount);
  const clientDataHash = await sha256(b64urlDecode(clientDataJSON));
  const signed = new Uint8Array(authData.length + clientDataHash.length);
  signed.set(authData, 0);
  signed.set(clientDataHash, authData.length);

  const sigRaw = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      opts.privateKey,
      signed
    )
  );
  if (opts.corruptSig) {
    sigRaw[0] ^= 0xff;
  }

  return {
    credentialPublicKey: opts.publicKeyCoseB64,
    response: {
      id: opts.credentialId,
      rawId: opts.credentialId,
      type: "public-key",
      response: {
        clientDataJSON,
        authenticatorData: b64urlEncode(authData),
        signature: b64urlEncode(sigRaw),
      },
    },
  };
}

describe("webauthn verifyAuthentication", () => {
  it("accepts a valid ES256 assertion and rejects a bad signature", async () => {
    const pair = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"]
    )) as CryptoKeyPair;
    const cose = await cosePublicKeyFromCryptoKey(pair.publicKey);
    const publicKeyCoseB64 = b64urlEncode(cose);
    const challenge = b64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
    const credentialId = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));

    const good = await buildAssertion({
      privateKey: pair.privateKey,
      publicKeyCoseB64,
      challenge,
      signCount: 1,
      credentialId,
    });
    const accepted = await verifyAuthentication({
      response: good.response,
      expectedChallenge: challenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      credentialPublicKey: good.credentialPublicKey,
      counter: 0,
    });
    expect(accepted.newCounter).toBe(1);

    const bad = await buildAssertion({
      privateKey: pair.privateKey,
      publicKeyCoseB64,
      challenge,
      signCount: 2,
      credentialId,
      corruptSig: true,
    });
    await expect(
      verifyAuthentication({
        response: bad.response,
        expectedChallenge: challenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        credentialPublicKey: bad.credentialPublicKey,
        counter: 1,
      })
    ).rejects.toThrow(/signature_invalid/);
  });

  it("registrationOptionsJSON only advertises ES256 (-7)", () => {
    const opts = registrationOptionsJSON({
      rpName: "offlineweb",
      rpID: RP_ID,
      userID: "admin-1",
      userName: "admin",
      challenge: "abc",
      excludeCredentialIds: [],
    });
    expect(opts.pubKeyCredParams).toEqual([
      { type: "public-key", alg: -7 },
    ]);
  });
});
