// Where to go after log in. The value comes from the URL (?next=...), so anyone can write it
// into a link: only a path on this site is accepted. Used on the server and in the browser.
export const DEFAULT_NEXT = "/chat";

export function safeNextPath(value: unknown): string {
  if (typeof value !== "string") return DEFAULT_NEXT;
  // Browsers read "//host" and "/\host" as another site, and drop tabs and line breaks first.
  const isSafe = value.startsWith("/") && !value.includes("//") && !value.includes("\\") && !/\p{Cc}/u.test(value);
  return isSafe ? value : DEFAULT_NEXT;
}

// The log in page that leads back to path.
export function loginPath(path: string): string {
  return `/login?next=${encodeURIComponent(safeNextPath(path))}`;
}
