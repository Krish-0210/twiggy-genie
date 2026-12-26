// Request body for sending a message to Genie.
import { z } from "zod";
import { MAX_MESSAGE_CHARS } from "@/server/genie/limits";

export const chatMessageSchema = z.strictObject({
  // Chosen by the client: a new UUID for each new message, and the same one when it sends a
  // message again. Lower case, so the same id is always recognised.
  message_id: z.uuid("message_id must be a UUID").toLowerCase(),
  message: z
    .string("message must be a text")
    .trim()
    .min(1, "message must not be empty")
    .max(MAX_MESSAGE_CHARS, `message must not be longer than ${MAX_MESSAGE_CHARS} characters`)
    // Postgres cannot store this character.
    .refine((text) => !text.includes("\u0000"), "message must not contain the NUL character"),
  // The bill on the user's screen, sent by the Confirm button. The message is refused when it is
  // not the open one. A typed message leaves it out.
  confirmation_id: z.string("confirmation_id must be a text").min(1).max(100).optional(),
});
