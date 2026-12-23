import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  // Demo speed-up for the order status simulator. It divides every stage time: 60 makes a
  // 40-minute ETA deliver in 40 seconds. A whole number keeps the stage comparison exact.
  ORDER_STATUS_SPEEDUP: z.coerce.number().int().min(1).max(3600).default(1),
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
