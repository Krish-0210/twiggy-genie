import { NextResponse, type NextRequest } from "next/server";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { evalTokenSchema } from "@/server/schemas/eval";
import { createEvalUser } from "@/server/services/eval";

// Intentionally no rate limit: automated tests may call this many times.
// Parsing finishes before any database write, so invalid input never creates a user.
// No cookie is set and the response has no other fields.
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const input = evalTokenSchema.parse(await readJsonBody(request));
    const { token } = await createEvalUser(input);
    return NextResponse.json({ token }, { status: 200 });
  });
}
