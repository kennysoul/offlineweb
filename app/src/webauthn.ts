function b64urlToBuffer(s: string): ArrayBuffer {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function bufferToB64url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

type PublicKeyCredentialJSON = {
  id: string;
  rawId: string;
  type: string;
  response: Record<string, unknown>;
};

export async function createPasskey(
  options: PublicKeyCredentialCreationOptionsJSON
): Promise<PublicKeyCredentialJSON> {
  const publicKey: PublicKeyCredentialCreationOptions = {
    ...options,
    challenge: b64urlToBuffer(options.challenge),
    user: {
      ...options.user,
      id: b64urlToBuffer(options.user.id),
    },
    excludeCredentials: options.excludeCredentials?.map((c) => ({
      ...c,
      id: b64urlToBuffer(c.id),
      type: "public-key",
    })),
  };
  const cred = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential;
  const att = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufferToB64url(att.clientDataJSON),
      attestationObject: bufferToB64url(att.attestationObject),
      transports:
        typeof att.getTransports === "function" ? att.getTransports() : undefined,
    },
  };
}

export async function getPasskey(
  options: PublicKeyCredentialRequestOptionsJSON
): Promise<PublicKeyCredentialJSON> {
  const publicKey: PublicKeyCredentialRequestOptions = {
    ...options,
    challenge: b64urlToBuffer(options.challenge),
    allowCredentials: options.allowCredentials?.map((c) => ({
      ...c,
      id: b64urlToBuffer(c.id),
      type: "public-key",
    })),
  };
  const cred = (await navigator.credentials.get({
    publicKey,
  })) as PublicKeyCredential;
  const assertion = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: bufferToB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: bufferToB64url(assertion.clientDataJSON),
      authenticatorData: bufferToB64url(assertion.authenticatorData),
      signature: bufferToB64url(assertion.signature),
      userHandle: assertion.userHandle
        ? bufferToB64url(assertion.userHandle)
        : null,
    },
  };
}

/** Subset of WebAuthn JSON option shapes returned by our API. */
export type PublicKeyCredentialCreationOptionsJSON = {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: PublicKeyCredentialParameters[];
  timeout?: number;
  attestation?: AttestationConveyancePreference;
  excludeCredentials?: { id: string; type: string }[];
  authenticatorSelection?: AuthenticatorSelectionCriteria;
};

export type PublicKeyCredentialRequestOptionsJSON = {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials?: { id: string; type: string }[];
  userVerification?: UserVerificationRequirement;
};
