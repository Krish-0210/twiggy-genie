// Next.js calls register() once when the server starts, before it handles any request.
// Building the dummy password hash here means the first log in with an unknown email
// costs one scrypt, like every other log in, instead of two.
export async function register() {
  // Only the Node.js server has node:crypto; skip the edge runtime.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDummyPasswordHash } = await import("@/server/lib/password");
    await getDummyPasswordHash();
  }
}
