// Keeps ids and secrets out of the result files. A real id becomes a short name such as cnf_1, always
// the same one, so it is still clear which bill an order belongs to.

const CONFIRMATION_ID = /cnf_[\w-]{16,}/g;
const TOKEN = /tg_[\w-]{16,}/g;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const GOOGLE_KEY = /AIza[\w-]*/g;

// One redactor per chat: the names start again at 1. Every UUID that is not the user's is an order.
export function createRedactor(secrets: string[], userId?: string) {
  const names = new Map<string, string>();
  const counts = { cnf: 0, order: 0 };

  function alias(kind: keyof typeof counts, id: string): string {
    const key = id.toLowerCase() === userId?.toLowerCase() ? "user" : names.get(id);
    if (key !== undefined) return key;
    const name = `${kind}_${++counts[kind]}`;
    names.set(id, name);
    return name;
  }

  function cleanText(text: string): string {
    let result = text;
    for (const secret of realSecrets(secrets)) result = result.replaceAll(secret, "[secret]");
    return result
      .replace(TOKEN, "[token]")
      .replace(GOOGLE_KEY, "[key]")
      .replace(CONFIRMATION_ID, (id) => alias("cnf", id))
      .replace(UUID, (id) => alias("order", id.toLowerCase()));
  }

  // Deep: strings, arrays, and the keys and values of objects.
  function clean<T>(value: T): T {
    if (typeof value === "string") return cleanText(value) as T;
    if (Array.isArray(value)) return value.map(clean) as T;
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [cleanText(key), clean(item)])) as T;
    }
    return value;
  }

  return { clean };
}

// An empty text is in every text, so an unset secret must not count.
function realSecrets(secrets: string[]): string[] {
  return secrets.filter((secret) => secret !== "");
}

// The last look before a file is written. It never repeats what it found.
export function assertClean(text: string, secrets: string[]): void {
  const problems = [
    { what: "a token", found: text.search(TOKEN) >= 0 },
    { what: "a confirmation id", found: text.search(CONFIRMATION_ID) >= 0 },
    { what: "a user or order id", found: text.search(UUID) >= 0 },
    { what: "a Google key", found: text.includes("AIza") },
    { what: "a secret of this run", found: realSecrets(secrets).some((secret) => text.includes(secret)) },
  ].filter(({ found }) => found);
  if (problems.length > 0) {
    throw new Error(`This text must not be saved, because it has ${problems.map(({ what }) => what).join(" and ")}.`);
  }
}
