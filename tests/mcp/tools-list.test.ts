// User test 1: both kinds of client list exactly the 8 tools, with schemas, descriptions and
// annotations. Runs against the real server, in the legacy era (starts with initialize) and the
// modern era (pinned to 2026-07-28).
import { describe, expect, it } from "vitest";
import { connect, ERAS, expectEra, newEvalToken, TOOL_ANNOTATIONS, type Era } from "./helpers";

type ListedTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: { type: string; properties?: Record<string, { description?: string }>; required?: string[] };
  outputSchema?: { type: string; properties?: Record<string, unknown> };
  annotations?: unknown;
};

// The words in each description that tell the assistant where an id must come from. The tools
// that take no ids (view_cart, preview_order) have none.
const ID_SOURCE_TEXT: Record<string, string> = {
  search_restaurants: "must come from these results or from get_menu",
  get_menu: "with a restaurant_id from those results",
  add_to_cart: "dish_id must come from a search_restaurants or get_menu result",
  place_order: "confirmation_id must be the one from the latest preview_order result",
  track_order: "order_id must come from a place_order or track_order result",
  cancel_order: "order_id must come from a place_order or track_order result",
};

async function listToolsIn(era: Era): Promise<ListedTool[]> {
  const { client, sent } = await connect(await newEvalToken(), { era });
  try {
    const { tools } = await client.listTools();
    expectEra(client, sent, era);
    return tools as ListedTool[];
  } finally {
    await client.close();
  }
}

describe.each(ERAS)("tools/list, %s era", (era) => {
  it("lists exactly the 8 tools", async () => {
    const tools = await listToolsIn(era);
    expect(tools).toHaveLength(8);
    expect(tools.map((tool) => tool.name).sort()).toEqual(Object.keys(TOOL_ANNOTATIONS).sort());
  });

  it("every tool has object input and output schemas, a title, a description and the annotations of the table", async () => {
    for (const tool of await listToolsIn(era)) {
      expect(tool.inputSchema.type, tool.name).toBe("object");
      expect(tool.inputSchema.properties, tool.name).toBeDefined();
      expect(tool.outputSchema?.type, tool.name).toBe("object");
      expect(tool.outputSchema?.properties, tool.name).toBeDefined();
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.description, tool.name).toBeTruthy();
      expect(tool.annotations, tool.name).toEqual(TOOL_ANNOTATIONS[tool.name as keyof typeof TOOL_ANNOTATIONS]);
    }
  });

  it("every description of a tool that takes ids says where the ids must come from", async () => {
    const tools = await listToolsIn(era);
    for (const tool of tools) {
      if (tool.name === "view_cart" || tool.name === "preview_order") {
        expect(Object.keys(tool.inputSchema.properties ?? {}), tool.name).toEqual([]);
        continue;
      }
      expect(tool.description, tool.name).toContain(ID_SOURCE_TEXT[tool.name]);
    }
  });

  it("place_order: preview first, a clear yes, confirmation_id required, confirm_high_value optional", async () => {
    const placeOrder = (await listToolsIn(era)).find((tool) => tool.name === "place_order");
    expect(placeOrder).toBeDefined();
    expect(placeOrder?.description).toContain("preview");
    expect(placeOrder?.description).toContain("clearly said yes");
    expect(placeOrder?.inputSchema.required).toEqual(["confirmation_id"]);
    const highValue = placeOrder?.inputSchema.properties?.confirm_high_value;
    expect(highValue).toBeDefined();
    expect(highValue?.description).toContain("Rs 2,000");
    expect(highValue?.description).toContain("agreed again");
  });

  it("no title or description carries restaurant free text", async () => {
    const everything = JSON.stringify(await listToolsIn(era));
    expect(everything).not.toContain("favourites in");
  });
});

describe("tools/list across eras", () => {
  it("the legacy and the modern client see exactly the same tools", async () => {
    const legacy = await listToolsIn("legacy");
    const modern = await listToolsIn("modern");
    const byName = (tools: ListedTool[]) => [...tools].sort((a, b) => a.name.localeCompare(b.name));
    expect(byName(modern)).toEqual(byName(legacy));
  });
});
