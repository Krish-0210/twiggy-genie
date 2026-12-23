import { NextResponse, type NextRequest } from "next/server";
import { requireUser } from "@/server/http/auth";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { updateProfileSchema } from "@/server/schemas/profile";
import { getProfile, updateProfile } from "@/server/services/profile";

// The user id always comes from the verified token (requireUser), never from the body or URL.
export async function GET(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    return NextResponse.json(await getProfile(user.id));
  });
}

export async function PATCH(request: NextRequest) {
  return handleRoute(async () => {
    const user = await requireUser(request);
    const input = updateProfileSchema.parse(await readJsonBody(request));
    return NextResponse.json(await updateProfile(user.id, input));
  });
}
