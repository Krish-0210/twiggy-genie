import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "@/server/errors";
import { getClientIp } from "@/server/http/auth";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { EVAL_TOKENS_PER_MINUTE, evalTokenLimiter } from "@/server/lib/rate-limit";
import { evalTokenSchema } from "@/server/schemas/eval";
import { createEvalUser } from "@/server/services/eval";

// The rate limit per client address is generous, because automated tests call this many times.
// In a running server there is always an address: Next sets X-Forwarded-For from the connection
// when no proxy did. Only a direct call of this function, as in tests, has none and is not limited.
// Parsing finishes before any database write, so invalid input never creates a user.
// No cookie is set and the response has no other fields.
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const clientIp = getClientIp(request);
    const retryAfterSeconds = clientIp === null ? 0 : evalTokenLimiter.hit(clientIp);
    if (retryAfterSeconds > 0) {
      const message = `Too many test tokens: at most ${EVAL_TOKENS_PER_MINUTE} a minute per address. Try again in ${retryAfterSeconds} seconds.`;
      throw new AppError(429, "RATE_LIMITED", message, retryAfterSeconds);
    }
    const input = evalTokenSchema.parse(await readJsonBody(request));
    const { token } = await createEvalUser(input);
    return NextResponse.json({ token }, { status: 200 });
  });
}
