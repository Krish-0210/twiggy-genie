// One error type for every failure we expect. The route helper turns it into a JSON response.
export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function badRequest(message: string): AppError {
  return new AppError(400, "BAD_REQUEST", message);
}

export function unauthorized(message = "Unauthorized"): AppError {
  return new AppError(401, "UNAUTHORIZED", message);
}

export function notFound(what: string): AppError {
  return new AppError(404, "NOT_FOUND", `${what} not found`);
}

export function conflict(message: string): AppError {
  return new AppError(409, "CONFLICT", message);
}

export function tooManyAttempts(retryAfterSeconds: number): AppError {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return new AppError(
    429,
    "TOO_MANY_ATTEMPTS",
    `Too many failed log in attempts. Try again in ${minutes} minutes.`,
    retryAfterSeconds,
  );
}
