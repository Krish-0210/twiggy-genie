// Builds MCP tool results. Every tool handler is runTool(...) around one service call, so a
// refusal or an unexpected error always becomes the same kind of tool error.
import type { ToolErrorResult, ToolResultWithStructuredContent } from "@modelcontextprotocol/server";
import { ZodError } from "zod";
import { AppError, nextStepFor } from "@/server/errors";

const INTERNAL_MESSAGE = "Something went wrong on the server.";

// The one place the three lines of a tool error are written. Some clients show the assistant
// only the text content, so the code, the message and the next step must all be in it.
export function formatToolErrorText(code: string, message: string, nextStep: string): string {
  return `Error code: ${code}\nMessage: ${message}\nNext step: ${nextStep}`;
}

// A success: the structured result (checked by the SDK against the tool's output schema) plus
// a short text version for clients that read only the text.
export function toolSuccess<T>(structured: T, text: string): ToolResultWithStructuredContent<T> {
  return { content: [{ type: "text", text }], structuredContent: structured };
}

// A refusal or an unexpected error as a tool result the assistant can read.
// - No structuredContent and no _meta: the output schema describes a success, and the text is
//   the single place that carries the error.
// - Never the error's stack, cause or SQL: an unexpected error gets a fixed message, and the
//   real error goes only to the server log.
export function toolError(error: unknown): ToolErrorResult {
  let code: string;
  let message: string;
  let nextStep: string;

  if (error instanceof AppError) {
    // 1. A refusal from a service: its own code, message and next step.
    code = error.code;
    message = error.message;
    nextStep = nextStepFor(error.code, error.nextStep);
  } else if (error instanceof ZodError) {
    // 2. Arguments that a service schema refused.
    code = "VALIDATION_ERROR";
    message = error.issues.map((issue) => issue.message).join("; ");
    nextStep = nextStepFor("VALIDATION_ERROR");
  } else {
    // 3. Anything else. Log only the error itself, never the arguments or the token.
    console.error(error);
    code = "INTERNAL_ERROR";
    message = INTERNAL_MESSAGE;
    nextStep = nextStepFor("INTERNAL_ERROR");
  }

  return { isError: true, content: [{ type: "text", text: formatToolErrorText(code, message, nextStep) }] };
}

// Runs a tool handler body. A thrown error's message would otherwise be sent to the client
// by the SDK, so every error is caught here and replaced by toolError.
export async function runTool<T>(
  fn: () => Promise<ToolResultWithStructuredContent<T>>,
): Promise<ToolResultWithStructuredContent<T> | ToolErrorResult> {
  try {
    return await fn();
  } catch (error) {
    return toolError(error);
  }
}
