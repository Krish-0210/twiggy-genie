import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { handleRoute } from "@/server/http/route";
import { orderIdSchema } from "@/server/schemas/orders";
import { getOrder } from "@/server/services/orders";

// Another user's order id gets the same 404 as a made-up one (the service filters by user).
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const id = orderIdSchema.parse((await params).id);
    return NextResponse.json(await getOrder(user.id, id));
  });
}
