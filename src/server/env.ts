import { z } from "zod";

// A bare hostname (twiggy.example.com, localhost) or a bracketed IPv6 address ([::1]).
// No scheme, port, path or wildcard.
const HOSTNAME_RE = /^(\[[0-9A-Fa-f:]+\]|[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*)$/;
const HOSTNAME_HINT = "use bare hostnames such as twiggy.example.com, with no scheme, port or path";

// "a, b ,," -> ["a", "b"]
function splitHostnames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

// A blank value in .env means "not set".
const optionalText = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Demo speed-up for the order status simulator. It divides every stage time: 60 makes a
  // 40-minute ETA deliver in 40 seconds. A whole number keeps the stage comparison exact.
  ORDER_STATUS_SPEEDUP: z.coerce.number().int().min(1).max(3600).default(1),
  // Hostnames a browser Origin header may have on /mcp, comma-separated. Hostnames only,
  // because the SDK's Origin check ignores ports. A request with no Origin header always
  // passes (non-browser MCP clients send none). At deployment, add the live domain here,
  // with no code change.
  MCP_ALLOWED_ORIGIN_HOSTNAMES: z
    .string()
    .default("localhost,127.0.0.1,[::1]")
    .transform(splitHostnames)
    .pipe(
      z
        .array(z.string().regex(HOSTNAME_RE, `each entry must be a hostname: ${HOSTNAME_HINT}`))
        .min(1, `the list is empty: ${HOSTNAME_HINT}`),
    ),
  // Genie (the chat agent). Only sending a chat message needs the key.
  GEMINI_API_KEY: optionalText,
  GEMINI_MODEL: optionalText.transform((value) => value ?? "gemini-3.5-flash-lite"),
  // A second model for when the first one is slow, rate limited or down. Blank: no fallback.
  GEMINI_FALLBACK_MODEL: z.string().trim().default("gemini-helium").transform((value) => value || undefined),
  // Where Genie finds its tools: our own /mcp endpoint.
  GENIE_MCP_URL: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.string().url().default("http://127.0.0.1:3000/mcp"),
  ),
});

export type Env = z.infer<typeof envSchema>;

// Called lazily (never at module top level) so `next build` works without a .env file.
export function getEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment variables: ${problems}`);
  }
  return result.data;
}
