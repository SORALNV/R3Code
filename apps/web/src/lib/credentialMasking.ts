export const REDACTED_CREDENTIAL = "[redacted]";

const REDACTED = REDACTED_CREDENTIAL;

const SAFE_KEY_SUFFIXES = new Set([
  "count",
  "counts",
  "usage",
  "limit",
  "limits",
  "length",
  "len",
  "size",
  "type",
  "types",
  "budget",
  "max",
  "min",
  "total",
  "input",
  "output",
  "estimated",
  "estimate",
  "stats",
  "info",
  "rate",
  "rates",
  "price",
  "prices",
  "window",
  "seconds",
  "ms",
  "ttl",
  "expiry",
  "expires",
  "name",
  "names",
  "label",
  "labels",
  "prefix",
  "suffix",
  "hint",
  "description",
  "policy",
  "field",
  "fields",
  "format",
  "source",
  "provider",
  "path",
  "file",
  "files",
  "version",
  "mode",
  "method",
  "scheme",
]);

const STRONG_LAST_WORDS = new Set([
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "pass",
  "secret",
  "secrets",
  "credential",
  "credentials",
  "authorization",
  "cookie",
  "cookies",
  "apikey",
  "accesskey",
  "secretkey",
  "privatekey",
  "clientsecret",
  "authtoken",
  "accesstoken",
  "refreshtoken",
  "idtoken",
  "sessionid",
]);

const KEY_PREFIXES = new Set([
  "api",
  "access",
  "secret",
  "private",
  "auth",
  "authorization",
  "signing",
  "encryption",
  "encrypt",
  "master",
  "license",
  "service",
  "account",
  "storage",
  "subscription",
  "webhook",
  "bearer",
  "session",
  "ssh",
  "tls",
  "ssl",
  "app",
  "application",
  "consumer",
  "client",
  "partner",
  "admin",
  "root",
  "deploy",
  "deployment",
  "registry",
  "hmac",
  "aes",
  "rsa",
  "pem",
  "pgp",
  "gpg",
  "github",
  "gitlab",
  "openai",
  "anthropic",
  "aws",
  "azure",
  "gcp",
  "google",
  "stripe",
  "twilio",
  "sendgrid",
  "mailgun",
  "datadog",
  "sentry",
  "cloudflare",
  "npm",
  "pypi",
  "huggingface",
  "hf",
]);

const TOKEN_PREFIXES = new Set([
  "api",
  "access",
  "auth",
  "authorization",
  "bearer",
  "refresh",
  "id",
  "oauth",
  "session",
  "github",
  "gitlab",
  "openai",
  "anthropic",
  "aws",
  "azure",
  "gcp",
  "google",
  "slack",
  "discord",
  "bot",
  "user",
  "service",
  "account",
  "client",
  "personal",
  "pat",
  "csrf",
  "xsrf",
  "jwt",
  "invite",
  "reset",
  "verification",
  "magic",
  "webhook",
  "signing",
  "upload",
  "download",
  "push",
  "deploy",
]);

const TOKEN_SAFE_PREFIXES = new Set([
  "max",
  "min",
  "total",
  "input",
  "output",
  "estimated",
  "estimate",
  "num",
  "number",
  "count",
  "avg",
  "average",
  "sum",
]);

const VALUE_PREFIXES = new Set([
  "secret",
  "token",
  "password",
  "passwd",
  "passphrase",
  "pwd",
  "auth",
  "authorization",
  "cookie",
  "credential",
  "apikey",
  "accesskey",
  "secretkey",
  "privatekey",
  "clientsecret",
  "bearer",
]);

const ENV_CONTAINER_KEYS = new Set([
  "env",
  "environment",
  "envvars",
  "environmentvariables",
  "processenv",
]);

const AUTH_SCHEME_PREFIXES = new Set(["basic", "bearer", "proxy", "oauth", "jwt", "api", "token"]);

function splitKeyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
}

function isEnvContainerKey(key: string): boolean {
  return ENV_CONTAINER_KEYS.has(splitKeyWords(key).join(""));
}

function isSensitiveKeyName(key: string): boolean {
  const words = splitKeyWords(key);
  if (words.length === 0) return false;
  const last = words[words.length - 1]!;
  const previous = words.length > 1 ? words[words.length - 2] : undefined;
  const beforePrevious = words.length > 2 ? words[words.length - 3] : undefined;
  if (SAFE_KEY_SUFFIXES.has(last)) return false;
  if (STRONG_LAST_WORDS.has(last)) return true;
  if (last === "id" && previous === "session") return true;
  if ((last === "key" || last === "keys") && previous !== undefined && KEY_PREFIXES.has(previous)) {
    return true;
  }
  if (last === "token") return previous === undefined || !TOKEN_SAFE_PREFIXES.has(previous);
  if (last === "tokens") return previous !== undefined && TOKEN_PREFIXES.has(previous);
  if (
    (last === "value" ||
      last === "values" ||
      last === "string" ||
      last === "header" ||
      last === "headers" ||
      last === "data" ||
      last === "payload") &&
    previous !== undefined &&
    (VALUE_PREFIXES.has(previous) ||
      ((previous === "key" || previous === "keys") &&
        beforePrevious !== undefined &&
        KEY_PREFIXES.has(beforePrevious)))
  ) {
    return true;
  }
  if (last === "auth" && previous !== undefined && AUTH_SCHEME_PREFIXES.has(previous)) {
    return true;
  }
  if (words.includes("authorization")) return true;
  if (
    (words.includes("cookie") || words.includes("cookies")) &&
    (last === "cookie" ||
      last === "cookies" ||
      last === "header" ||
      last === "headers" ||
      last === "value" ||
      last === "values" ||
      last === "string" ||
      last === "token" ||
      last === "secret")
  ) {
    return true;
  }
  if (
    (words.includes("password") ||
      words.includes("passwd") ||
      words.includes("passphrase") ||
      words.includes("pwd")) &&
    (last === "hash" ||
      last === "salt" ||
      last === "digest" ||
      last === "raw" ||
      last === "plain" ||
      last === "encoded" ||
      last === "encrypted")
  ) {
    return true;
  }
  if (
    (words.includes("secret") || words.includes("secrets")) &&
    (last === "hash" ||
      last === "raw" ||
      last === "plain" ||
      last === "encoded" ||
      last === "encrypted")
  ) {
    return true;
  }
  if (
    (words.includes("credential") || words.includes("credentials")) &&
    (last === "value" ||
      last === "values" ||
      last === "string" ||
      last === "data" ||
      last === "header" ||
      last === "headers")
  ) {
    return true;
  }
  return false;
}

const KEY_VALUE_RE =
  /(?<![A-Za-z0-9_$])(["']?)([A-Za-z_$][A-Za-z0-9_$.-]{0,63})\1[ \t\r\n]*(?::=|:|=)[ \t\r\n]*/g;

function scanStringLiteral(text: string, start: number): number {
  const quote = text[start];
  let index = start + 1;
  while (index < text.length) {
    const char = text[index];
    if (char === "\\") {
      index += 2;
      continue;
    }
    if (char === quote) return index + 1;
    index += 1;
  }
  return text.length;
}

function findMatchingBracket(text: string, start: number): number {
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let index = start;
  while (index < text.length) {
    const char = text[index];
    if (char === '"' || char === "'") {
      index = scanStringLiteral(text, index);
      continue;
    }
    if (char === open) depth += 1;
    else if (char === close) {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
    index += 1;
  }
  return -1;
}

function preserveNewlines(original: string, replacement: string): string {
  let newlines = 0;
  for (let index = 0; index < original.length; index += 1) {
    if (original[index] === "\n") newlines += 1;
  }
  return newlines === 0 ? replacement : replacement + "\n".repeat(newlines);
}

function quotedReplacement(quote: string, original: string): string {
  let newlines = 0;
  for (let index = 0; index < original.length; index += 1) {
    if (original[index] === "\n") newlines += 1;
  }
  return quote + REDACTED + "\n".repeat(newlines) + quote;
}

function maskJsonStringValues(text: string, start: number, end: number): string {
  let out = "";
  let index = start;
  while (index < end) {
    const char = text[index];
    if (char === '"' || char === "'") {
      const literalEnd = Math.min(scanStringLiteral(text, index), end);
      let next = literalEnd;
      while (next < end && /\s/.test(text[next]!)) next += 1;
      if (text[next] === ":") {
        out += text.slice(index, literalEnd);
      } else {
        const original = text.slice(index, literalEnd);
        out += quotedReplacement(char, original);
      }
      index = literalEnd;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function isAuthLikeKey(key: string): boolean {
  const words = splitKeyWords(key);
  return (
    words.some(
      (word) =>
        word === "authorization" ||
        word === "cookie" ||
        word === "cookies" ||
        word === "header" ||
        word === "headers",
    ) ||
    (words.includes("auth") && words.some((word) => word === "token" || word === "key"))
  );
}

function scanBareValue(text: string, start: number, key: string): number {
  const header = isAuthLikeKey(key);
  let index = start;
  while (index < text.length) {
    const char = text[index]!;
    if (
      char === "\r" ||
      char === "\n" ||
      char === '"' ||
      char === "'" ||
      char === "}" ||
      char === "]" ||
      char === ")" ||
      char === ">" ||
      char === "<"
    ) {
      break;
    }
    if (header) {
      if (char === ",") break;
    } else if (/\s/.test(char) || char === "," || char === ";" || char === "&" || char === "|") {
      break;
    }
    index += 1;
  }
  return index;
}

function isBooleanOrNull(text: string, start: number): boolean {
  const slice = text.slice(start, start + 6);
  return /^(?:true|false|null)(?=$|[^A-Za-z0-9_$])/.test(slice);
}

const MAX_NESTED_JSON_DEPTH = 3;

function maskKeyValueText(text: string, depth: number): string {
  let out = "";
  let last = 0;
  let coveredUntil = 0;
  for (const match of text.matchAll(KEY_VALUE_RE)) {
    const start = match.index ?? 0;
    if (start < coveredUntil) continue;
    const key = match[2] ?? "";
    const valueStart = start + match[0].length;
    if (valueStart >= text.length) continue;
    const envContainer = isEnvContainerKey(key);
    const sensitive = isSensitiveKeyName(key);
    const first = text[valueStart];
    let replacementEnd = valueStart;
    let replacement = "";
    if (!envContainer && !sensitive) {
      if (
        depth < MAX_NESTED_JSON_DEPTH &&
        first === '"' &&
        (text[valueStart + 1] === "{" || text[valueStart + 1] === "[")
      ) {
        const end = scanStringLiteral(text, valueStart);
        try {
          const decoded = JSON.parse(text.slice(valueStart, end)) as unknown;
          if (typeof decoded === "string") {
            const nested = maskCredentialsDepth(decoded, depth + 1);
            if (nested !== decoded) {
              replacementEnd = end;
              replacement = JSON.stringify(nested);
            }
          }
        } catch {
          // Not valid JSON: leave the string for the token patterns below.
        }
      }
    } else if (envContainer && (first === "{" || first === "[")) {
      const end = findMatchingBracket(text, valueStart);
      if (end === -1) {
        replacementEnd = text.length;
        replacement = REDACTED;
      } else {
        const original = text.slice(valueStart, end);
        const masked = maskJsonStringValues(text, valueStart, end);
        if (masked === original) continue;
        replacementEnd = end;
        replacement = masked;
      }
    } else if (sensitive) {
      if (first === '"' || first === "'") {
        const end = scanStringLiteral(text, valueStart);
        const content = text.slice(valueStart + 1, end - 1);
        if (content === REDACTED) continue;
        replacementEnd = end;
        replacement = quotedReplacement(first, text.slice(valueStart, end));
      } else if (first === "{" || first === "[") {
        const end = findMatchingBracket(text, valueStart);
        if (end === -1) {
          replacementEnd = text.length;
          replacement = REDACTED;
        } else {
          const original = text.slice(valueStart, end);
          const masked = maskJsonStringValues(text, valueStart, end);
          if (masked === original) continue;
          replacementEnd = end;
          replacement = masked;
        }
      } else {
        if (isBooleanOrNull(text, valueStart)) continue;
        const end = scanBareValue(text, valueStart, key);
        if (end <= valueStart) continue;
        const original = text.slice(valueStart, end);
        if (original === REDACTED) continue;
        replacementEnd = end;
        replacement = preserveNewlines(original, REDACTED);
      }
    } else {
      continue;
    }
    if (replacementEnd <= valueStart) continue;
    out += text.slice(last, valueStart) + replacement;
    last = replacementEnd;
    coveredUntil = replacementEnd;
  }
  return last === 0 ? text : out + text.slice(last);
}

const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, (match: string) => string]> = [
  [
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
    (match) => preserveNewlines(match, REDACTED),
  ],
  [
    /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@"'<>]+:[^\s/@"'<>]+@/gi,
    (match) => match.replace(/^(.*:\/\/)[\s\S]*@$/, `$1${REDACTED}@`),
  ],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, () => REDACTED],
  [/\b(?:sk|rk)-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}/g, () => REDACTED],
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/g, () => REDACTED],
  [/\bfw_[A-Za-z0-9_-]{16,}/g, () => REDACTED],
  [/\bwhsec_[A-Za-z0-9]{16,}/g, () => REDACTED],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, () => REDACTED],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, () => REDACTED],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, () => REDACTED],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, () => REDACTED],
  [/\bglpat-[A-Za-z0-9_-]{20,}/g, () => REDACTED],
  [/\bnpm_[A-Za-z0-9]{20,}/g, () => REDACTED],
  [/\bhf_[A-Za-z0-9]{20,}/g, () => REDACTED],
  [/\bpypi-[A-Za-z0-9_-]{20,}/g, () => REDACTED],
  [/\bya29\.[A-Za-z0-9_-]{20,}/g, () => REDACTED],
];

function looksLikeOpaqueToken(token: string): boolean {
  return (
    /[0-9._~+/=-]/.test(token) ||
    token.length >= 24 ||
    (token.length % 4 === 0 && /[a-z]/.test(token) && /[A-Z]/.test(token))
  );
}

function maskCredentialsDepth(text: string, depth: number): string {
  if (!text) return text;
  let out = maskKeyValueText(text, depth);
  for (const [pattern, replace] of SECRET_PATTERNS) {
    out = out.replace(pattern, (match) => replace(match));
  }
  out = out.replace(/\bBearer[ \t]+([A-Za-z0-9._~+/=-]{12,})/g, (match, token: string) =>
    looksLikeOpaqueToken(token) ? `Bearer ${REDACTED}` : match,
  );
  out = out.replace(/\bBasic[ \t]+([A-Za-z0-9+/]{12,}={0,2})/g, (match, token: string) =>
    looksLikeOpaqueToken(token) ? `Basic ${REDACTED}` : match,
  );
  return out;
}

/** Masks credentials in displayed text while leaving the surrounding formatting intact. */
export function maskCredentials(text: string): string {
  return maskCredentialsDepth(text, 0);
}
