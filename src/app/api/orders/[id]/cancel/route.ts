import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { handleRoute } from "@/server/http/route";
import { orderIdSchema } from "@/server/schemas/orders";
import { cancelOrder } from "@/server/services/orders";

// Repeat-safe: cancelling an already cancelled order returns it unchanged.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const id = orderIdSchema.parse((await params).id);
    return NextResponse.json(await cancelOrder(user.id, id));
  });
}
