import { describe, expect, it } from "vitest";
import { codeChallenge, randomToken } from "../src/lib/pkce.ts";

describe("PKCE", () => {
  it("makes a 43-character base64url verifier, different each time", () => {
    const verifier = randomToken();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(randomToken()).not.toBe(verifier);
  });

  it("computes the S256 challenge from RFC 7636 appendix B", async () => {
    expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});
