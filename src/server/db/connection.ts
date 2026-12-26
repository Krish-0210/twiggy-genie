// Builds the settings of a Postgres connection pool from DATABASE_URL and DATABASE_CA_FILE.
// The errors go to the server log, so they name the variable and never contain any part of its value.
import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PoolConfig } from "pg";

export class ConnectionSettingError extends Error {
  constructor(
    readonly variable: "DATABASE_URL" | "DATABASE_CA_FILE",
    readonly reason: string,
  ) {
    super(`${variable} ${reason}`);
    this.name = "ConnectionSettingError";
  }
}

const ENCODE_HINT = "percent-encode special characters in the user name and password";

function badUrl(reason: string) {
  return new ConnectionSettingError("DATABASE_URL", reason);
}

function canDecode(text: string): boolean {
  try {
    decodeURIComponent(text);
    return true;
  } catch {
    return false;
  }
}

// An unencoded character in a password can leave a URL that parses but points to the wrong host:
// postgres://user:12#x@host/db is the host "user". So we check more than "is it a URL".
export function checkDatabaseUrl(value: string, withCa: boolean): string {
  const text = value.trim();
  if (!text) throw badUrl("is missing");
  if (!/^postgres(ql)?:\/\//i.test(text)) throw badUrl("must start with postgres:// or postgresql://");
  if (text.includes("#")) throw badUrl(`contains a "#": ${ENCODE_HINT} (# is %23)`);
  if (/\s/.test(text)) throw badUrl(`contains a space: ${ENCODE_HINT} (a space is %20)`);
  if (/%(?![0-9a-f]{2})/i.test(text)) throw badUrl(`has a "%" that is not a percent code: ${ENCODE_HINT} (% is %25)`);

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    // The original error is dropped, because it carries the whole URL.
    throw badUrl(`is not a valid URL: ${ENCODE_HINT}`);
  }
  if (![url.username, url.password, url.hostname, url.pathname].every(canDecode)) {
    throw badUrl(`has a percent code that is not valid text: ${ENCODE_HINT}`);
  }
  // An "@" this late means that a "/" or "?" in the password ended the host part too early.
  if (url.pathname.includes("@") || url.search.includes("@")) {
    throw badUrl(`has an "@" after the host: ${ENCODE_HINT} (/ is %2F, ? is %3F, @ is %40)`);
  }
  if (!url.hostname) throw badUrl("has no host");
  if (url.pathname.length < 2) throw badUrl("has no database name");

  if (withCa) {
    // pg lets these override our ssl object, which could switch the certificate check off.
    for (const name of url.searchParams.keys()) {
      if (/^(ssl|uselibpqcompat$)/i.test(name)) {
        throw badUrl("must have no ssl parameters such as sslmode, because DATABASE_CA_FILE already turns on verified SSL");
      }
    }
  }
  return text;
}

export function readCaFile(file: string): string {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
    throw new ConnectionSettingError("DATABASE_CA_FILE", `points to a file that cannot be read (${code})`);
  }
  const blocks = text.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  try {
    if (!blocks) throw new Error("no certificate");
    for (const block of blocks) new X509Certificate(block);
  } catch {
    throw new ConnectionSettingError("DATABASE_CA_FILE", "points to a file without a valid PEM certificate");
  }
  return text;
}

export function poolConfig(url: string, caFile?: string): PoolConfig {
  const connectionString = checkDatabaseUrl(url, caFile !== undefined);
  return {
    connectionString,
    // Fail after 5 seconds instead of waiting forever, so /api/health can answer.
    connectionTimeoutMillis: 5000,
    keepAlive: true,
    // No own host name check here: pg passes the host to Node, which compares it with the certificate.
    ...(caFile !== undefined && { ssl: { ca: readCaFile(caFile), rejectUnauthorized: true } }),
  };
}
