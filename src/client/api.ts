// The only place where the browser calls our API. The log in token is in an httpOnly cookie:
// the browser sends it by itself and this code never sees it.
import { loginPath } from "./safe-next";

export class ApiError extends Error {
  constructor(
    public status: number, // 0 when no answer came
    public code: string, // look up the text for the user with messageFor(code)
    message: string, // the server's own words
    public retryAfterSeconds: number | null = null,
    public fields: string[] = [], // for VALIDATION_ERROR: the names of the refused fields
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function networkError(): ApiError {
  return new ApiError(0, "NETWORK", "No answer from the server");
}

type RequestOptions = {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown; // sent as JSON
  signal?: AbortSignal;
  loginOn401?: boolean; // false on the log in form, where 401 means a wrong password
};

// Returns the JSON of a successful answer (undefined for 204) or throws an ApiError.
// T is the shape our own server promises; it is not checked again here.
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, signal, loginOn401 = true } = options;
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error; // the caller stopped it, so nothing failed
    throw networkError();
  }

  if (!response.ok) {
    const error = await errorFromResponse(response);
    if (error.status === 401 && loginOn401) goToLogin();
    throw error;
  }
  if (response.status === 204) return undefined as T;
  try {
    return (await response.json()) as T;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw networkError(); // the answer broke off
  }
}

// Reads our error JSON. Also for the chat stream, which does not use request().
export async function errorFromResponse(response: Response): Promise<ApiError> {
  const body: ErrorBody | null = await response.json().catch(() => null);
  const fields = (body?.error?.details ?? []).map((issue) => String(issue.path?.[0] ?? ""));
  return new ApiError(
    response.status,
    // A proxy's error page is not our JSON.
    body?.error?.code ?? "INTERNAL_ERROR",
    body?.error?.message ?? "Something went wrong",
    parseRetryAfter(response.headers.get("Retry-After")),
    [...new Set(fields.filter(Boolean))],
  );
}

type ErrorBody = {
  error?: { code?: string; message?: string; details?: { path?: PropertyKey[] }[] };
};

// Our server always sends whole seconds.
function parseRetryAfter(value: string | null): number | null {
  return value !== null && /^\d+$/.test(value) ? Number(value) : null;
}

// A full page load, so nothing of the old session stays in memory.
export function goToLogin(): void {
  window.location.assign(loginPath(window.location.pathname + window.location.search));
}
