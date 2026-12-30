import { describe, expect, it } from "vitest";
import { getGoogleAccessToken, normalizePrivateKeyPem } from "../src/clients/google-auth";

async function generateTestPkcs8Pem(): Promise<string> {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey("pkcs8", keyPair.privateKey)) as ArrayBuffer,
  );
  const b64 = Buffer.from(pkcs8).toString("base64");
  const lines = b64.match(/.{1,64}/g)?.join("\n") ?? b64;
  return `-----BEGIN PRIVATE KEY-----\n${lines}\n-----END PRIVATE KEY-----\n`;
}

describe("normalizePrivateKeyPem", () => {
  it("unescapes literal \\n sequences and trims outer quotes", () => {
    const raw = '"-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"';
    expect(normalizePrivateKeyPem(raw)).toBe(
      "-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----",
    );
  });
});

describe("getGoogleAccessToken", () => {
  it("signs an RS256 JWT and exchanges it for an OAuth2 access token", async () => {
    const pem = await generateTestPkcs8Pem();
    let capturedUrl = "";
    let capturedBody = "";

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedBody = String(init?.body ?? "");
      return new Response(JSON.stringify({ access_token: "ya29.test-token", expires_in: 3600 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    };

    const token = await getGoogleAccessToken("bot@rock.iam.gserviceaccount.com", pem, mockFetch);

    expect(token).toBe("ya29.test-token");
    expect(capturedUrl).toBe("https://oauth2.googleapis.com/token");

    const params = new URLSearchParams(capturedBody);
    expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");

    const assertion = params.get("assertion") ?? "";
    const parts = assertion.split(".");
    expect(parts).toHaveLength(3);

    const header = JSON.parse(Buffer.from(parts[0]!, "base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
    expect(header).toEqual({ alg: "RS256", typ: "JWT" });
    expect(claims.iss).toBe("bot@rock.iam.gserviceaccount.com");
    expect(claims.scope).toBe("https://www.googleapis.com/auth/spreadsheets.readonly");
    expect(claims.aud).toBe("https://oauth2.googleapis.com/token");
    expect(claims.exp - claims.iat).toBe(3600);
  });
});
