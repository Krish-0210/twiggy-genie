import { NextResponse, type NextRequest } from "next/server";
import { setAuthCookie } from "@/server/http/auth";
import { handleRoute, readJsonBody } from "@/server/http/route";
import { signUpSchema } from "@/server/schemas/auth";
import { signUp } from "@/server/services/auth";
import { toProfileJson } from "@/server/services/profile";

export async function POST(request: NextRequest) {
  return handleRoute(async () => {
    const input = signUpSchema.parse(await readJsonBody(request));
    const { token, user } = await signUp(input);
    const response = NextResponse.json({ token, user: toProfileJson(user) }, { status: 201 });
    setAuthCookie(response, token);
    return response;
  });
}
