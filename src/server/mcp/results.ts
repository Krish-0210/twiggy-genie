// Builds MCP tool results. Every tool handler is runTool(...) around one service call, so a
// refusal or an unexpected error always becomes the same kind of tool error.
import type { McpServer, ToolErrorResult, ToolResultWithStructuredContent } from "@modelcontextprotocol/server";
import { ZodError } from "zod";
import { AppError, nextStepFor } from "@/server/errors";
import { inputErrorNextStep } from "@/server/mcp/descriptions";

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

// The SDK checks a tool's arguments against its input schema before our handler runs (for
// example a missing confirmation_id, an unknown key such as delivery_address, or limit 11).
// It answers a failure with an isError result whose single text block is this prefix plus the
// schema issues (McpServer.validateToolInput in @modelcontextprotocol/server 2.6.0).
export const SDK_INPUT_ERROR_PREFIX = "Input validation error: ";

// Rewrites only that SDK text into the three-line tool error format, with code
// VALIDATION_ERROR, the SDK's issue text as the message and the given next step.
// Every other result, including our own tool errors, is returned unchanged. The SDK has
// already refused the call, so no handler ran and nothing changed.
export function formatSdkInputError<R>(result: R, nextStep: string = nextStepFor("VALIDATION_ERROR")): R | ToolErrorResult {
  const sdkText = sdkInputErrorText(result);
  if (sdkText === null) return result;
  const message = sdkText.slice(SDK_INPUT_ERROR_PREFIX.length);
  return {
    isError: true,
    content: [{ type: "text", text: formatToolErrorText("VALIDATION_ERROR", message, nextStep) }],
  };
}

// The text of an SDK input validation error, or null for any other result.
function sdkInputErrorText(result: unknown): string | null {
  if (typeof result !== "object" || result === null) return null;
  const { isError, content } = result as { isError?: unknown; content?: unknown };
  if (isError !== true || !Array.isArray(content) || content.length !== 1) return null;
  const block = content[0] as { type?: unknown; text?: unknown };
  if (block.type !== "text" || typeof block.text !== "string") return null;
  return block.text.startsWith(SDK_INPUT_ERROR_PREFIX) ? block.text : null;
}

// The tool name of a tools/call request, or undefined for any other shape.
function toolNameOf(request: unknown): string | undefined {
  if (typeof request !== "object" || request === null) return undefined;
  const params = (request as { params?: unknown }).params;
  if (typeof params !== "object" || params === null) return undefined;
  const name = (params as { name?: unknown }).name;
  return typeof name === "string" ? name : undefined;
}

type RequestMiddleware = Parameters<McpServer["server"]["use"]>[1];

// The tools/call middleware. `next` runs outside the try, so an error from the SDK or from
// next propagates exactly as it would without this hook. If formatting itself ever fails, the
// client still gets the SDK's own refusal: the same result object, unchanged. The call never
// crashes and nothing leaks (only the error is logged, never the request or its arguments).
export const formatSdkInputErrors: RequestMiddleware = async (request, ctx, next) => {
  const result = await next(request, ctx);
  try {
    return formatSdkInputError(result, inputErrorNextStep(toolNameOf(request)));
  } catch (error) {
    console.error(error);
    return result;
  }
};
