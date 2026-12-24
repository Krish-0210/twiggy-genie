// Builds the Gemini model. The values are passed in: the genie folder never reads env itself.
import { createGoogle } from "@ai-sdk/google";
import type { LanguageModel } from "ai";
import { genieError } from "./errors";

// The id is kept next to the model, so we can record which model answered.
export type GenieModel = { id: string; model: LanguageModel };

function notConfigured(variable: string) {
  return genieError("GENIE_NOT_CONFIGURED", { message: `Genie is not configured: ${variable} is not set.` });
}

export function createGeminiModel(options: { apiKey?: string; model?: string }): GenieModel {
  if (!options.apiKey) throw notConfigured("GEMINI_API_KEY");
  if (!options.model) throw notConfigured("GEMINI_MODEL");
  const google = createGoogle({ apiKey: options.apiKey });
  return { id: options.model, model: google(options.model) };
}
