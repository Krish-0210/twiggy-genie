// The command line of the eval script, and the check that an address is on this computer.
import { parseArgs } from "node:util";
import { ScriptError } from "../genie-shared";
import { RESERVE } from "./pacing";

export type RunOptions = {
  kind: "run";
  name: string;
  ids: number[] | null; // null: all, or with resume those of the file
  resume: boolean;
  maxRequests: number;
};

export type Options =
  | RunOptions
  | { kind: "judge"; name: string }
  | { kind: "compare"; before: string; after: string };

const DEFAULT_MAX_REQUESTS = 230;

export function parseOptions(args: string[], knownIds: number[]): Options {
  const { values, positionals } = parse(args);
  const others = Object.keys(values).length - 1;

  if (values.compare) {
    if (positionals.length !== 2 || others > 0) throw new ScriptError("Use it like this: --compare <before> <after>");
    return { kind: "compare", before: fileName(positionals[0]), after: fileName(positionals[1]) };
  }
  if (positionals.length > 0) throw new ScriptError(`Unknown option: ${positionals[0]}`);
  if (values.judge !== undefined) {
    if (others > 0) throw new ScriptError("--judge works alone: --judge <name>");
    return { kind: "judge", name: fileName(values.judge) };
  }
  return {
    kind: "run",
    name: fileName(values.name ?? "latest"),
    ids: values.ids === undefined ? null : idList(values.ids, knownIds),
    resume: values.resume ?? false,
    maxRequests: requestLimit(values["max-requests"]),
  };
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        name: { type: "string" },
        ids: { type: "string" },
        resume: { type: "boolean" },
        "max-requests": { type: "string" },
        judge: { type: "string" },
        compare: { type: "boolean" },
      },
    });
  } catch (error) {
    throw new ScriptError((error as Error).message.split(/\n|\. /)[0]);
  }
}

// The name becomes a file name, so it can never lead to another folder.
function fileName(name: string): string {
  if (!/^[a-z0-9-]+$/.test(name)) throw new ScriptError("A name may only have a-z, 0-9 and -");
  return name;
}

function idList(text: string, knownIds: number[]): number[] {
  const parts = text.split(",").map((part) => part.trim());
  const unknown = parts.filter((part) => !/^\d+$/.test(part) || !knownIds.includes(Number(part)));
  if (unknown.length > 0) throw new ScriptError(`There is no intent with this id: ${unknown.join(", ") || "(empty)"}`);
  return [...new Set(parts.map(Number))];
}

function requestLimit(text: string | undefined): number {
  if (text === undefined) return DEFAULT_MAX_REQUESTS;
  if (!/^\d+$/.test(text) || Number(text) < RESERVE) {
    throw new ScriptError(`--max-requests must be a whole number of at least ${RESERVE}, because one message may need that many`);
  }
  return Number(text);
}

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

export function isLocal(address: string): boolean {
  const url = URL.parse(address);
  // The Postgres driver lets ?host= in the address win over the real host part.
  return url !== null && LOCAL_HOSTS.includes(url.hostname) && !url.searchParams.has("host");
}
