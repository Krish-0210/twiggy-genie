// Wraps every route handler so errors become consistent JSON responses.
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, badRequest } from "@/server/errors";

export async function handleRoute(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof AppError) {
      const body: { error: { code: string; message: string; next_step?: string } } = {
        error: { code: error.code, message: error.message },
      };
      // Stage 1 errors have no next step, so their shape is unchanged.
      if (error.nextStep !== undefined) {
        body.error.next_step = error.nextStep;
      }
      const response = NextResponse.json(body, { status: error.status });
      if (error.retryAfterSeconds !== undefined) {
        response.headers.set("Retry-After", String(error.retryAfterSeconds));
      }
      return response;
    }
    if (error instanceof ZodError) {
      const message = error.issues.map((issue) => issue.message).join("; ");
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message, details: error.issues } },
        { status: 400 },
      );
    }
    // Log only the error itself. Never log the request, its body or its headers,
    // because they can contain passwords and tokens.
    console.error(error);
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Something went wrong" } },
      { status: 500 },
    );
  }
}

export async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw badRequest("Request body must be JSON");
  }
}

// The same, but stops reading as soon as the body is larger than maxBytes.
export async function readSmallJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;
      if (size > maxBytes) break; // leaving the loop cancels the rest of the body
      chunks.push(chunk);
    }
    if (size <= maxBytes) return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw badRequest("Request body must be JSON");
  }
  throw new AppError(413, "BODY_TOO_LARGE", `Request body must not be larger than ${maxBytes} bytes`);
}
