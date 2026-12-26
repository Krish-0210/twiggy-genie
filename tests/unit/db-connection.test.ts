import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { rootCertificates } from "node:tls";
import { Client, type Pool } from "pg";
import { afterAll, afterEach, describe, expect, test, vi } from "vitest";
import { createDb } from "@/server/db";
import { ConnectionSettingError, poolConfig } from "@/server/db/connection";

const MARKER = "MarkerPassword";
const URL_OK = `postgres://twiggy:${MARKER}@db.example.com:5432/twiggy`;

const folder = mkdtempSync(path.join(tmpdir(), "twiggy-ca-"));
const caFile = path.join(folder, "ca.pem");
const CA = `${rootCertificates[0]}\n${rootCertificates[1]}\n`;
writeFileSync(caFile, CA);

afterAll(() => rmSync(folder, { recursive: true }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function refusal(url: string, file?: string): ConnectionSettingError {
  try {
    poolConfig(url, file);
  } catch (error) {
    expect(error).toBeInstanceOf(ConnectionSettingError);
    const refused = error as ConnectionSettingError;
    // No part of the value may be in anything that a log could print.
    expect(`${refused.message} ${refused.stack} ${JSON.stringify(refused)}`).not.toContain(MARKER);
    expect(refused.cause).toBeUndefined();
    return refused;
  }
  throw new Error("The settings were accepted");
}

describe("poolConfig", () => {
  test("without a CA file there is no ssl key", () => {
    expect(poolConfig(URL_OK)).toEqual({
      connectionString: URL_OK,
      connectionTimeoutMillis: 5000,
      keepAlive: true,
    });
    // As today: a local URL may still choose its own SSL mode.
    expect(poolConfig(`${URL_OK}?sslmode=disable`)).not.toHaveProperty("ssl");
  });

  test("with a CA file the certificate is verified against it", () => {
    expect(poolConfig(URL_OK, caFile)).toMatchObject({
      connectionTimeoutMillis: 5000,
      keepAlive: true,
      ssl: { ca: CA, rejectUnauthorized: true },
    });
  });

  test.each([
    "sslmode=disable",
    "sslmode=no-verify",
    "sslmode=verify-full",
    "ssl=false",
    "ssl=0",
    "sslrootcert=other.pem",
    "sslcert=a.pem",
    "sslkey=a.key",
    "sslnegotiation=direct",
    "uselibpqcompat=true",
    "application_name=x&sslmode=disable",
    "%73slmode=disable",
  ])("with a CA file ?%s is refused", (query) => {
    expect(refusal(`${URL_OK}?${query}`, caFile).message).toMatch(/^DATABASE_URL must have no ssl parameters/);
  });

  test("other URL parameters stay allowed with a CA file", () => {
    expect(poolConfig(`${URL_OK}?application_name=twiggy`, caFile)).toHaveProperty("ssl");
  });

  test.each([
    ["blank", "  ", /is missing/],
    ["another protocol", `mysql://u:${MARKER}@host/db`, /must start with postgres/],
    ["no protocol", `u:${MARKER}@host/db`, /must start with postgres/],
    ["#", `postgres://u:12#${MARKER}@host/db`, /contains a "#".*%23/],
    ["a space", `postgres://u:a ${MARKER}@host/db`, /contains a space.*%20/],
    ["broken %", `postgres://u:${MARKER}%zz@host/db`, /"%" that is not a percent code.*%25/],
    ["% at the end", `postgres://u:${MARKER}%@host/db`, /"%" that is not a percent code/],
    ["a percent code that is not text", `postgres://u:${MARKER}%FF@host/db`, /not valid text/],
    ["/ that parses", `postgres://u:12/${MARKER}@host/db`, /"@" after the host/],
    ["/ and ? that parse", `postgres://u:1/2?${MARKER}@host/db`, /"@" after the host/],
    ["/ that does not parse", `postgres://u:${MARKER}/x@host/db`, /is not a valid URL/],
    ["no host", `postgres:///db?password=${MARKER}`, /has no host/],
    ["no database", `postgres://u:${MARKER}@host`, /has no database name/],
    ["no database but a slash", `postgres://u:${MARKER}@host/`, /has no database name/],
  ])("%s is refused", (_name, url, message) => {
    const error = refusal(url);
    expect(error.message).toMatch(/^DATABASE_URL /);
    expect(error.message).toMatch(message);
  });

  test("a percent-encoded password reaches pg decoded", () => {
    const config = poolConfig("postgres://twiggy:a%40%23%2F%3F%25b@db.example.com/twiggy", caFile);
    const client = new Client(config);
    expect(client.password).toBe("a@#/?%b");
    expect(client.host).toBe("db.example.com");
    expect(client.database).toBe("twiggy");
  });

  test("a missing CA file is refused", () => {
    const error = refusal(URL_OK, path.join(folder, `${MARKER}.pem`));
    expect(error.message).toBe("DATABASE_CA_FILE points to a file that cannot be read (ENOENT)");
  });

  test.each([
    ["no certificate", MARKER],
    ["a broken certificate", `-----BEGIN CERTIFICATE-----\n${MARKER}\n-----END CERTIFICATE-----`],
  ])("a CA file with %s is refused", (_name, content) => {
    const file = path.join(folder, "bad.pem");
    writeFileSync(file, content);
    expect(refusal(URL_OK, file).message).toBe("DATABASE_CA_FILE points to a file without a valid PEM certificate");
  });
});

describe("createDb", () => {
  // pg builds each client from pool.options, so a client shows what a connection really uses.
  const sslOf = (pool: Pool) => (new Client(pool.options) as unknown as { ssl: unknown }).ssl;

  test("the pool keeps the CA and the check, from the argument or the variable", async () => {
    const byArgument = createDb(URL_OK, caFile).pool;
    vi.stubEnv("DATABASE_CA_FILE", ` ${caFile} `);
    const byVariable = createDb(URL_OK).pool;
    for (const pool of [byArgument, byVariable]) {
      expect(sslOf(pool)).toMatchObject({ rejectUnauthorized: true, ca: readFileSync(caFile, "utf8") });
      await pool.end();
    }
  });

  test.each([undefined, "", "  "])("DATABASE_CA_FILE %j means no SSL", async (value) => {
    vi.stubEnv("DATABASE_CA_FILE", value);
    const { pool } = createDb(URL_OK);
    expect(sslOf(pool)).toBe(false);
    await pool.end();
  });

  test("a broken idle connection does not crash the process and logs no message text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { pool } = createDb(URL_OK);
    const error = Object.assign(new Error(`detail ${MARKER}`), { code: "57P01" });
    expect(() => pool.emit("error", error, new Client())).not.toThrow();
    expect(log.mock.calls).toEqual([["Database connection lost: Error 57P01"]]);
    await pool.end();
  });
});
