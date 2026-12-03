import crypto from "node:crypto";

/**
 * AES-256-GCM für User-API-Keys. Format: v1.<iv>.<tag>.<ciphertext> (base64url).
 * Schlüssel = SHA-256(APP_SECRET). Keys verlassen den Server nur entschlüsselt
 * Richtung LLM-Provider – niemals Richtung Frontend.
 */
function key(): Buffer {
  const secret = process.env.APP_SECRET;
  if (!secret || secret.length < 16) {
    throw new Error("APP_SECRET fehlt oder ist zu kurz (min. 16 Zeichen). Siehe .env.example.");
  }
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv, tag, enc].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function decryptSecret(payload: string): string {
  const [v, iv, tag, enc] = payload.split(".");
  if (v !== "v1" || !iv || !tag || !enc) throw new Error("Unbekanntes Secret-Format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(enc, "base64url")), decipher.final()]).toString("utf8");
}

/** "sk-proj-abc…wxyz" → "sk-...wxyz" */
export function maskKey(k: string): string {
  const trimmed = k.trim();
  const prefix = trimmed.match(/^[a-zA-Z]+-/)?.[0] ?? "";
  return `${prefix}...${trimmed.slice(-4)}`;
}

export function sha256(s: string): string {
  return crypto.createHash("sha256").update(s).digest("hex");
}

export function randomId(bytes = 12): string {
  return crypto.randomBytes(bytes).toString("base64url");
}
