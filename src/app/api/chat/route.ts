import { after } from "next/server";
import { getEnv } from "@/server/env";
import { openMcp } from "@/server/genie/mcp";
import { createGeminiModel } from "@/server/genie/model";
import { createChatHandlers } from "@/server/http/chat";
import { chatLimiter, SharedChatLimiter } from "@/server/lib/rate-limit";
import { createChatStore } from "@/server/services/chat";

export const dynamic = "force-dynamic";

// Read for every message, so the app builds and starts without a Gemini key.
function getModels() {
  const { GEMINI_API_KEY: apiKey, GEMINI_MODEL: model, GEMINI_FALLBACK_MODEL: fallback } = getEnv();
  return {
    model: createGeminiModel({ apiKey, model }),
    fallbackModel: fallback ? createGeminiModel({ apiKey, model: fallback }) : null,
  };
}

// Made for the first message, because the build must not need the env file.
let sharedLimiter: SharedChatLimiter | undefined;

function getSharedLimiter() {
  const { CHAT_MAX_MESSAGES_PER_MINUTE: perMinute, CHAT_MAX_MESSAGES_PER_DAY: perDay } = getEnv();
  return (sharedLimiter ??= new SharedChatLimiter(perMinute, perDay));
}

export const { GET, POST, DELETE } = createChatHandlers({
  getModels,
  openMcp: (token) => openMcp({ url: getEnv().GENIE_MCP_URL, token }),
  store: createChatStore(),
  limiter: chatLimiter,
  getSharedLimiter,
  now: () => new Date(),
  // Next.js waits for this promise before a normal shutdown, also when the client has gone away.
  keepAlive: (turn) => after(turn),
});
