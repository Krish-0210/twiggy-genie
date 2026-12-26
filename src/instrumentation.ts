// Next.js calls register() once when the server starts, before it handles any request.
export async function register() {
  // This file is also compiled for the edge runtime, which has no process.exit, files or
  // node:crypto. So everything is imported here, only in the Node.js server.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { stopOnBadEnv } = await import("@/server/startup");
    stopOnBadEnv();

    // Building the dummy password hash here means the first log in with an unknown email
    // costs one scrypt, like every other log in, instead of two.
    const { getDummyPasswordHash } = await import("@/server/lib/password");
    await getDummyPasswordHash();
  }
}
