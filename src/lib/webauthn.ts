/**
 * Minimal WebAuthn (Passkey) RP helpers for Cloudflare Workers.
 * Supports attestation none + ES256 (P-256), which covers typical platform passkeys.
 * @simplewebauthn/server was avoided: its @peculiar deps break under Workers ESM/vitest (tslib default export).
 */
import { decodeCBOR } from "@levischuck/tiny-cbor";
import { fromArrayBuffer, toArrayBuffer } from "@hexagon/base64";

export type RegistrationResponseJSON = {
  id: string;
  rawId: string;
  type: string;
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports?: string[];
  };
};

export type AuthenticationResponseJSON = {
  id: string;
  rawId: string;
  type: string;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string | null;
  };
};

export function b64urlEncode(bytes: ArrayBuffer | Uint8Array): string {
  if (bytes instanceof ArrayBuffer) {
    return fromArrayBuffer(bytes, true);
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return fromArrayBuffer(copy.buffer, true);
}

export function b64urlDecode(s: string): Uint8Array {
  return new Uint8Array(toArrayBuffer(s, true));
}

export function randomChallenge(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return b64urlEncode(bytes);
}

async function sha256(data: BufferSource): Promise<Uint8Array> {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(hash);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

type ClientData = {
  type: string;
  challenge: string;
  origin: string;
};

function parseClientData(clientDataJSONB64: string): ClientData {
  const json = new TextDecoder().decode(b64urlDecode(clientDataJSONB64));
  const data = JSON.parse(json) as ClientData;
  if (!data.type || !data.challenge || !data.origin) {
    throw new Error("invalid_client_data");
  }
  return data;
}

function assertClientData(
  data: ClientData,
  expected: { type: string; challenge: string; origin: string }
): void {
  if (data.type !== expected.type) throw new Error("bad_client_data_type");
  if (data.challenge !== expected.challenge) throw new Error("bad_challenge");
  if (data.origin !== expected.origin) throw new Error("bad_origin");
}

type AuthDataParsed = {
  rpIdHash: Uint8Array;
  flags: number;
  signCount: number;
  credentialId?: Uint8Array;
  credentialPublicKey?: Uint8Array;
};

function parseAuthData(authData: Uint8Array): AuthDataParsed {
  if (authData.length < 37) throw new Error("auth_data_too_short");
  const rpIdHash = authData.slice(0, 32);
  const flags = authData[32]!;
  const signCount = new DataView(
    authData.buffer,
    authData.byteOffset + 33,
    4
  ).getUint32(0);
  const result: AuthDataParsed = { rpIdHash, flags, signCount };

  const AT = (flags & 0x40) !== 0;
  if (AT) {
    let offset = 37;
    offset += 16; // aaguid
    if (authData.length < offset + 2) throw new Error("auth_data_cred_len");
    const credIdLen = new DataView(
      authData.buffer,
      authData.byteOffset + offset,
      2
    ).getUint16(0);
    offset += 2;
    if (authData.length < offset + credIdLen) throw new Error("auth_data_cred_id");
    result.credentialId = authData.slice(offset, offset + credIdLen);
    offset += credIdLen;
    result.credentialPublicKey = authData.slice(offset);
  }
  return result;
}

async function assertRpIdHash(
  rpIdHash: Uint8Array,
  rpID: string
): Promise<void> {
  const expected = await sha256(new TextEncoder().encode(rpID));
  if (!timingSafeEqual(rpIdHash, expected)) throw new Error("bad_rp_id_hash");
}

/** COSE EC2 P-256 key → CryptoKey for verify */
async function importCoseEs256PublicKey(
  coseKeyBytes: Uint8Array
): Promise<CryptoKey> {
  const decoded = decodeCBOR(coseKeyBytes) as Map<number, unknown>;
  const kty = decoded.get(1);
  const alg = decoded.get(3);
  const crv = decoded.get(-1);
  const x = decoded.get(-2);
  const y = decoded.get(-3);
  if (kty !== 2 || alg !== -7 || crv !== 1) {
    throw new Error("unsupported_cose_key");
  }
  if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array)) {
    throw new Error("invalid_cose_xy");
  }
  const jwk: JsonWebKey = {
    kty: "EC",
    crv: "P-256",
    x: b64urlEncode(x),
    y: b64urlEncode(y),
  };
  return crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"]
  );
}

/** WebAuthn ECDSA sig is ASN.1 DER; Web Crypto expects raw r||s (P-256 = 64 bytes). */
function derEcdsaToRaw(der: Uint8Array): Uint8Array {
  // SEQUENCE { INTEGER r, INTEGER s }
  if (der[0] !== 0x30) throw new Error("bad_der_sig");
  let offset = 2;
  if (der[1]! & 0x80) {
    const n = der[1]! & 0x7f;
    offset = 2 + n;
  }
  if (der[offset] !== 0x02) throw new Error("bad_der_r");
  const rLen = der[offset + 1]!;
  let r = der.slice(offset + 2, offset + 2 + rLen);
  offset = offset + 2 + rLen;
  if (der[offset] !== 0x02) throw new Error("bad_der_s");
  const sLen = der[offset + 1]!;
  let s = der.slice(offset + 2, offset + 2 + sLen);
  // Strip leading zero padding, then left-pad to 32 bytes
  while (r.length > 32 && r[0] === 0) r = r.slice(1);
  while (s.length > 32 && s[0] === 0) s = s.slice(1);
  if (r.length > 32 || s.length > 32) throw new Error("der_component_too_long");
  const raw = new Uint8Array(64);
  raw.set(r, 32 - r.length);
  raw.set(s, 64 - s.length);
  return raw;
}

export type RegistrationResult = {
  credentialId: string;
  publicKey: string; // base64url COSE key bytes
  counter: number;
  transports?: string[];
};

export async function verifyRegistration(opts: {
  response: RegistrationResponseJSON;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRPID: string;
}): Promise<RegistrationResult> {
  const clientData = parseClientData(opts.response.response.clientDataJSON);
  assertClientData(clientData, {
    type: "webauthn.create",
    challenge: opts.expectedChallenge,
    origin: opts.expectedOrigin,
  });

  const attObjBytes = b64urlDecode(opts.response.response.attestationObject);
  const attObj = decodeCBOR(attObjBytes) as Map<string, unknown>;
  const authDataRaw = attObj.get("authData");
  if (!(authDataRaw instanceof Uint8Array)) throw new Error("missing_auth_data");

  const authData = parseAuthData(authDataRaw);
  await assertRpIdHash(authData.rpIdHash, opts.expectedRPID);

  if ((authData.flags & 0x01) === 0) throw new Error("user_present_required");
  if (!authData.credentialId || !authData.credentialPublicKey) {
    throw new Error("missing_attested_credential");
  }

  // Ensure we can import (rejects non-ES256 early)
  await importCoseEs256PublicKey(authData.credentialPublicKey);

  const credentialId = b64urlEncode(authData.credentialId);
  if (
    credentialId !== opts.response.id &&
    credentialId !== opts.response.rawId
  ) {
    throw new Error("credential_id_mismatch");
  }

  return {
    credentialId,
    publicKey: b64urlEncode(authData.credentialPublicKey),
    counter: authData.signCount,
    transports: opts.response.response.transports,
  };
}

export type AuthenticationResult = {
  newCounter: number;
};

export async function verifyAuthentication(opts: {
  response: AuthenticationResponseJSON;
  expectedChallenge: string;
  expectedOrigin: string;
  expectedRPID: string;
  credentialPublicKey: string; // base64url COSE
  counter: number;
}): Promise<AuthenticationResult> {
  const clientData = parseClientData(opts.response.response.clientDataJSON);
  assertClientData(clientData, {
    type: "webauthn.get",
    challenge: opts.expectedChallenge,
    origin: opts.expectedOrigin,
  });

  const authDataBytes = b64urlDecode(opts.response.response.authenticatorData);
  const authData = parseAuthData(authDataBytes);
  await assertRpIdHash(authData.rpIdHash, opts.expectedRPID);
  if ((authData.flags & 0x01) === 0) throw new Error("user_present_required");

  // Counter: must increase when both sides non-zero
  if (opts.counter > 0 && authData.signCount > 0 && authData.signCount <= opts.counter) {
    throw new Error("counter_regression");
  }

  const clientDataHash = await sha256(
    b64urlDecode(opts.response.response.clientDataJSON)
  );
  const signed = new Uint8Array(authDataBytes.length + clientDataHash.length);
  signed.set(authDataBytes, 0);
  signed.set(clientDataHash, authDataBytes.length);

  const key = await importCoseEs256PublicKey(
    b64urlDecode(opts.credentialPublicKey)
  );
  const sigDer = b64urlDecode(opts.response.response.signature);
  const sig =
    sigDer.length === 64 ? sigDer : derEcdsaToRaw(sigDer);
  const ok = await crypto.subtle.verify(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    sig,
    signed
  );
  if (!ok) throw new Error("signature_invalid");

  return { newCounter: authData.signCount };
}

export function registrationOptionsJSON(opts: {
  rpName: string;
  rpID: string;
  userID: string;
  userName: string;
  challenge: string;
  excludeCredentialIds: string[];
}) {
  return {
    challenge: opts.challenge,
    rp: { name: opts.rpName, id: opts.rpID },
    user: {
      id: b64urlEncode(new TextEncoder().encode(opts.userID)),
      name: opts.userName,
      displayName: opts.userName,
    },
    pubKeyCredParams: [{ type: "public-key" as const, alg: -7 }],
    timeout: 60000,
    attestation: "none" as const,
    excludeCredentials: opts.excludeCredentialIds.map((id) => ({
      id,
      type: "public-key" as const,
    })),
    authenticatorSelection: {
      residentKey: "preferred" as const,
      userVerification: "preferred" as const,
    },
  };
}

export function authenticationOptionsJSON(opts: {
  rpID: string;
  challenge: string;
  allowCredentialIds: string[];
}) {
  return {
    challenge: opts.challenge,
    timeout: 60000,
    rpId: opts.rpID,
    allowCredentials: opts.allowCredentialIds.map((id) => ({
      id,
      type: "public-key" as const,
    })),
    userVerification: "preferred" as const,
  };
}
