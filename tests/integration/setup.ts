// Runs in every test file: closes the shared connection so the worker can exit.
import { afterAll } from "vitest";
import { closeDb } from "@/server/db";

afterAll(async () => {
  await closeDb();
});
