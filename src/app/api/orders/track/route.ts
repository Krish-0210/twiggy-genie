import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { queryToInput } from "@/server/http/query";
import { handleRoute } from "@/server/http/route";
import { trackOrderSchema } from "@/server/schemas/orders";
import { trackOrder } from "@/server/services/orders";

// Without order_id, this returns the user's latest order. "track" is a fixed path segment,
// so Next.js matches it before [id].
export async function GET(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const input = trackOrderSchema.parse(queryToInput(request.nextUrl.searchParams));
    return NextResponse.json(await trackOrder(user.id, input));
  });
}
