import { expect, it } from "vite-plus/test";
import { maskCredentials, REDACTED_CREDENTIAL } from "./credentialMasking";

it("masks common API keys, auth headers and standalone bearer tokens", () => {
  expect(maskCredentials("key sk-abcdefghijklmnopqrstu here")).toBe(
    `key ${REDACTED_CREDENTIAL} here`,
  );
  expect(maskCredentials("Authorization: Bearer abcdefghijklmnop123")).toBe(
    "Authorization: [redacted]",
  );
  expect(maskCredentials('curl -H "Authorization: Bearer abcdefghijklmnop123"')).toBe(
    'curl -H "Authorization: [redacted]"',
  );
  expect(maskCredentials("X-API-Key: abc123")).toBe("X-API-Key: [redacted]");
  expect(maskCredentials("Bearer abcdefghijklmnop123")).toBe("Bearer [redacted]");
  expect(maskCredentials("token ghp_abcdefghijklmnopqrstuvwx and AKIAABCDEFGHIJKLMNOP")).toBe(
    "token [redacted] and [redacted]",
  );
  expect(
    maskCredentials("jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop"),
  ).toBe("jwt [redacted]");
  expect(maskCredentials("Basic dXNlcjpwYXNz")).toBe("Basic [redacted]");
});

it("masks env assignments and URL credentials without hiding ordinary env values", () => {
  expect(maskCredentials("export OPENAI_API_KEY=abc123\nPATH=/usr/bin\nNODE_ENV=production")).toBe(
    "export OPENAI_API_KEY=[redacted]\nPATH=/usr/bin\nNODE_ENV=production",
  );
  expect(maskCredentials('DB_PASS="hunter2"')).toBe('DB_PASS="[redacted]"');
  expect(maskCredentials("DATABASE_URL=postgres://user:pass@db.example/app")).toBe(
    "DATABASE_URL=postgres://[redacted]@db.example/app",
  );
  expect(maskCredentials("GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwx")).toBe(
    "GITHUB_TOKEN=[redacted]",
  );
});

it("masks JSON secrets while preserving indentation, key order and harmless fields", () => {
  const source = `{
  "auth": {
    "apiKey": "sk-abcdefghijklmnopqrstu",
    "note": "ok"
  },
  "maxTokens": 4096,
  "tokenCount": 12,
  "publicKey": "public-value",
  "password": "hunter22"
}`;
  expect(maskCredentials(source)).toBe(`{
  "auth": {
    "apiKey": "[redacted]",
    "note": "ok"
  },
  "maxTokens": 4096,
  "tokenCount": 12,
  "publicKey": "public-value",
  "password": "[redacted]"
}`);
  expect(maskCredentials('token: "tok_live_1234567890" and go')).toBe('token: "[redacted]" and go');
  expect(maskCredentials("set password = hunter2; continue")).toBe(
    "set password = [redacted]; continue",
  );
});

it("masks secrets in JSON-encoded nested strings", () => {
  const source = JSON.stringify({
    body: JSON.stringify({ password: "hunter22", maxTokens: 12 }),
    note: "ok",
  });
  const masked = maskCredentials(source);
  expect(masked).not.toContain("hunter22");
  expect(JSON.parse(masked)).toEqual({
    body: JSON.stringify({ password: "[redacted]", maxTokens: 12 }),
    note: "ok",
  });
});

it("masks env object values while keeping the object structure", () => {
  const source = `{
  "env": {
    "NODE_ENV": "production",
    "OPENAI_API_KEY": "sk-abcdefghijklmnopqrstu"
  },
  "keep": "ok"
}`;
  expect(maskCredentials(source)).toBe(`{
  "env": {
    "NODE_ENV": "[redacted]",
    "OPENAI_API_KEY": "[redacted]"
  },
  "keep": "ok"
}`);
});

it("preserves line count when masking a multi-line private key", () => {
  const source = [
    "before",
    "-----BEGIN PRIVATE KEY-----",
    "c2FtcGxl",
    "-----END PRIVATE KEY-----",
    "after",
  ].join("\n");
  const masked = maskCredentials(source);
  expect(masked).not.toContain("c2FtcGxl");
  expect(masked.split("\n")).toHaveLength(5);
  expect(masked).toContain("before");
  expect(masked).toContain("after");
});

it("avoids common false positives", () => {
  const safe = [
    "max_tokens: 4096",
    "maxTokens: 4096",
    "tokenCount: 12",
    "input_tokens: 100",
    "outputTokens: 200",
    'publicKey: "public-value"',
    'primaryKey: "id"',
    'monkey: "banana"',
    'tokenizer: "cl100k"',
    'authentication: "oauth"',
    'session: "active"',
    'key: "value"',
    'secretary: "pat"',
    "PATH=/usr/bin",
    "NODE_ENV=production",
    "The token count is 5.",
    "Basic authentication",
  ].join("\n");
  expect(maskCredentials(safe)).toBe(safe);
});

it("is idempotent", () => {
  const source =
    'Authorization: Bearer abcdefghijklmnop123\n{"apiKey":"sk-abcdefghijklmnopqrstu","maxTokens":10}';
  const once = maskCredentials(source);
  expect(maskCredentials(once)).toBe(once);
});
