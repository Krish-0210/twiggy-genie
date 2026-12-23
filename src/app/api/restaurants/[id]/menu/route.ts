import { NextResponse, type NextRequest } from "next/server";
import { getOptionalUser } from "@/server/http/auth";
import { queryToInput } from "@/server/http/query";
import { handleRoute } from "@/server/http/route";
import { menuInputSchema } from "@/server/schemas/search";
import { getMenu, viewerFromUser } from "@/server/services/restaurants";

// Open to everyone. A valid token hides dishes that break the user's diet or allergens.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleRoute(async () => {
    const { id } = await params;
    const user = await getOptionalUser(request);
    const input = menuInputSchema.parse({ ...queryToInput(request.nextUrl.searchParams), restaurant_id: id });
    return NextResponse.json(await getMenu(input, user ? viewerFromUser(user) : null));
  });
}
