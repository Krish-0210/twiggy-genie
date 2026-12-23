import { NextResponse, type NextRequest } from "next/server";
import { getOptionalUser } from "@/server/http/auth";
import { queryToInput } from "@/server/http/query";
import { handleRoute } from "@/server/http/route";
import { searchInputSchema } from "@/server/schemas/search";
import { searchRestaurants, viewerFromUser } from "@/server/services/restaurants";

// Open to everyone. A valid token applies the user's diet, allergens and city.
export async function GET(request: NextRequest) {
  return handleRoute(async () => {
    const user = await getOptionalUser(request);
    const input = searchInputSchema.parse(queryToInput(request.nextUrl.searchParams));
    return NextResponse.json(await searchRestaurants(input, user ? viewerFromUser(user) : null));
  });
}
