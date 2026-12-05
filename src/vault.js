// Feature 5: Salted SHA-256 Privacy Vault PIN Lock (Web Crypto API — never stores plaintext PIN)

export const VAULT_KEY = "pv_vault_pin_v1";

export function isValidPin(pin) {
  return /^\d{4,8}$/.test(String(pin || ""));
}

export async function hashPin(pin, saltHex) {
  const data = new TextEncoder().encode(`${saltHex}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function generateSaltHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createVaultRecord(pin) {
  if (!isValidPin(pin)) throw new Error("PIN must be 4 to 8 digits");
  const salt = generateSaltHex(16);
  const hash = await hashPin(pin, salt);
  return { salt, hash };
}

export async function verifyPinAgainstRecord(pin, record) {
  if (!record || !record.salt || !record.hash || !isValidPin(pin)) return false;
  const candidate = await hashPin(pin, record.salt);
  // Constant-time string comparison
  if (candidate.length !== record.hash.length) return false;
  let diff = 0;
  for (let i = 0; i < candidate.length; i++) {
    diff |= candidate.charCodeAt(i) ^ record.hash.charCodeAt(i);
  }
  return diff === 0;
}

export function loadVaultRecord() {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveVaultRecord(record) {
  try {
    if (!record) localStorage.removeItem(VAULT_KEY);
    else localStorage.setItem(VAULT_KEY, JSON.stringify(record));
  } catch {}
}
