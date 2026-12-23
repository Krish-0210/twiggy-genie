import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { handleRoute } from "@/server/http/route";
import { viewCart } from "@/server/services/cart";

// The user id always comes from the verified token (requireUser).
export async function GET(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return NextResponse.json(await viewCart(user.id));
  });
}
