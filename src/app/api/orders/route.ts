import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { queryToInput } from "@/server/http/query";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { listOrdersSchema, placeOrderSchema } from "@/server/schemas/orders";
import { placeOrder } from "@/server/services/checkout";
import { listOrders } from "@/server/services/orders";

// Order history, newest first.
export async function GET(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const input = listOrdersSchema.parse(queryToInput(request.nextUrl.searchParams));
    return NextResponse.json(await listOrders(user.id, input));
  });
}

// Place an order. Needs a confirmation id from a preview; the address comes from the profile.
export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const input = placeOrderSchema.parse(await readJsonBody(request));
    return NextResponse.json(await placeOrder(user.id, input), { status: 201 });
  });
}
