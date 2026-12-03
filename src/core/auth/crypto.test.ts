import { describe, expect, it } from "vitest";

process.env.APP_SECRET = "unit-test-secret-1234567890";
const { decryptSecret, encryptSecret, maskKey } = await import("./crypto");

describe("crypto", () => {
  it("round-trips and is non-deterministic", () => {
    const a = encryptSecret("sk-proj-abcdef123456");
    const b = encryptSecret("sk-proj-abcdef123456");
    expect(a).not.toBe(b);
    expect(a).not.toContain("abcdef");
    expect(decryptSecret(a)).toBe("sk-proj-abcdef123456");
  });
  it("detects tampering", () => {
    const enc = encryptSecret("secret");
    const parts = enc.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });
  it("masks keys", () => {
    expect(maskKey("sk-proj-abcdef1234")).toBe("sk-...1234");
    expect(maskKey("AIzaSyXXXX9876")).toBe("...9876");
  });
});
