import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { handleRoute } from "@/server/http/route";
import { previewOrder } from "@/server/services/checkout";

// The preview takes no input, so the body is never read: nothing a client sends can change
// the address or the prices.
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return NextResponse.json(await previewOrder(user.id));
  });
}
