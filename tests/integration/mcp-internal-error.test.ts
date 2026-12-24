// An unexpected error inside a tool (here a database error from the cart service) becomes the
// fixed INTERNAL_ERROR tool error. No SQL, table name or stack ever reaches the client, and the
// HTTP answer is a normal 200 with a tool error, not a crash. In-process, because a real server
// cannot be made to throw a database error without a production hook.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/mcp/route";
import { makeUser } from "./helpers";

vi.mock("@/server/services/cart", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/services/cart")>();
  return {
    ...real,
    viewCart: async () => {
      throw Object.assign(new Error('relation "carts" does not exist'), {
        stack:
          'error: relation "carts" does not exist\n    at Parser.parseErrorMessage (node_modules/pg-protocol/dist/parser.js:1:1)',
      });
    },
  };
});

const INTERNAL_ERROR_TEXT =
  "Error code: INTERNAL_ERROR\nMessage: Something went wrong on the server.\nNext step: Try again in a moment. If it keeps failing, tell the user the service has a problem.";

let token: string;
const statuses: number[] = [];

beforeAll(async () => {
  ({ token } = await makeUser());
  // The real error is logged on the server only; keep the test output quiet.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe("an unexpected error in a tool", () => {
  it("is the fixed INTERNAL_ERROR text with HTTP 200, and leaks nothing", async () => {
    const client = new Client({ name: "twiggy-test", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      authProvider: { token: async () => token },
      fetch: async (url, init) => {
        const response = await POST(new Request(url, init));
        // Only POSTs carry MCP calls. The legacy client also opens a GET stream once, which the
        // stateless server answers with 405.
        if (init?.method === "POST") statuses.push(response.status);
        return response;
      },
    });
    await client.connect(transport);
    try {
      statuses.length = 0;
      const result = await client.callTool({ name: "view_cart", arguments: {} });
      expect(statuses).toEqual([200]);
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toBeUndefined();
      const content = result.content as { type: string; text: string }[];
      expect(content).toHaveLength(1);
      expect(content[0].type).toBe("text");
      expect(content[0].text).toBe(INTERNAL_ERROR_TEXT);
      const everything = JSON.stringify(result);
      for (const word of ["relation", "carts", "pg-protocol", "Parser", " at "]) {
        expect(everything, `must not contain "${word}"`).not.toContain(word);
      }
      // The real error went to the server log only.
      expect(console.error).toHaveBeenCalled();
    } finally {
      await client.close();
    }
  });
});
