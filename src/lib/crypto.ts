function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importAesKey(keyRaw: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const rawBytes = enc.encode(keyRaw);
  let keyBytes: Uint8Array;
  if (rawBytes.length === 32) {
    keyBytes = rawBytes;
  } else if (/^[0-9a-fA-F]{64}$/.test(keyRaw)) {
    const match = keyRaw.match(/.{1,2}/g);
    keyBytes = new Uint8Array(match ? match.map((b) => parseInt(b, 16)) : []);
  } else {
    const hash = await crypto.subtle.digest("SHA-256", rawBytes);
    keyBytes = new Uint8Array(hash);
  }
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function hashPassword(
  password: string,
  salt?: Uint8Array
): Promise<{ hashB64: string; saltB64: string }> {
  const saltBytes = salt ? new Uint8Array(salt) : crypto.getRandomValues(new Uint8Array(16));
  const pwBytes = new TextEncoder().encode(password);
  const key = await crypto.subtle.importKey(
    "raw",
    pwBytes,
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: 100_000,
      hash: "SHA-256",
    },
    key,
    256
  );
  const hashB64 = uint8ArrayToBase64(new Uint8Array(derivedBits));
  const saltB64 = uint8ArrayToBase64(saltBytes);
  return { hashB64, saltB64 };
}

export async function verifyPassword(
  password: string,
  hashB64: string,
  saltB64: string
): Promise<boolean> {
  try {
    const saltBytes = base64ToUint8Array(saltB64);
    const { hashB64: computedHashB64 } = await hashPassword(password, saltBytes);
    const a = base64ToUint8Array(hashB64);
    const b = base64ToUint8Array(computedHashB64);
    if (a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) {
      diff |= a[i] ^ b[i];
    }
    return diff === 0;
  } catch {
    return false;
  }
}

export async function encryptAesGcm(keyRaw: string, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await importAesKey(keyRaw);
  const enc = new TextEncoder();
  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(plaintext)
  );
  const ciphertextBytes = new Uint8Array(ciphertextBuffer);
  const combined = new Uint8Array(iv.length + ciphertextBytes.length);
  combined.set(iv, 0);
  combined.set(ciphertextBytes, iv.length);
  return uint8ArrayToBase64(combined);
}

export async function decryptAesGcm(keyRaw: string, payload: string): Promise<string> {
  const combined = base64ToUint8Array(payload);
  if (combined.length < 12 + 16) {
    throw new Error("Invalid ciphertext payload");
  }
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const key = await importAesKey(keyRaw);
  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext
  );
  return new TextDecoder().decode(decryptedBuffer);
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}
