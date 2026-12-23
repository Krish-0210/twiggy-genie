import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { addToCartSchema } from "@/server/schemas/cart";
import { addToCart } from "@/server/services/cart";

// Add, set or remove a dish. The cart service enforces every rule.
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const input = addToCartSchema.parse(await readJsonBody(request));
    return NextResponse.json(await addToCart(user.id, input));
  });
}
