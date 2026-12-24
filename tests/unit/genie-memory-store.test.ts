import { randomUUID } from "node:crypto";
import { createMemoryStore } from "@/server/genie/memory-store";
import { describeStore } from "../genie/store-behaviour";

describeStore("memory", createMemoryStore, async () => randomUUID());
