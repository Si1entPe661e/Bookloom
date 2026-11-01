import { vi } from "vitest";
import type { Workspace } from "../../src/core/model";
import type { CreationRecord } from "../../src/core/creation-schema";

// The structured data a request carries. Prompts are instructions followed by
// JSON; only the JSON is read, so instruction wording can change freely.
export function promptData<T = any>(prompt: string): T {
  const lines = prompt.split("\n");
  for (let i = 0; i < lines.length; i++)
    if (/^\s*[[{]/.test(lines[i]))
      try {
        return JSON.parse(lines.slice(i).join("\n"));
      } catch {
        /* Not the payload; keep looking. */
      }
  throw new Error("The prompt carries no JSON data.");
}

export type Role = CreationRecord["role"];
export type Call = {
  role: Role;
  model: string;
  prompt: string;
  data: any;
  images: string[];
  effort?: string;
  // The earlier text the reading agent may search, when it has book tools.
  book?: { blockId: string; chapter: string; text: string }[];
};
type Reply = { output: unknown } | Promise<{ output: unknown }>;
export type Respond = (call: Call) => Reply | unknown;

const meta = { threadId: "thread", turnId: "turn", usage: null };

// A model for runCreation that answers by the role of the record each request
// was reserved under, so it follows the creation pipeline, not the prompt text.
// `respond` returns the output; throw to fail that request.
export function creationModel(get: () => Workspace, respond: Respond) {
  const calls: Call[] = [];
  const analyse = vi.fn(
    async (
      requestId: string,
      model: string,
      prompt: string,
      _schema: unknown,
      images: string[] = [],
      effort?: string,
      book?: Call["book"],
    ) => {
      const record = get().project.creation.records.find(
        (r) => r.requestId === requestId,
      );
      if (!record) throw new Error("Request sent before it was saved.");
      const call: Call = {
        role: record.role,
        model,
        prompt,
        data: promptData(prompt),
        images,
        effort,
        book,
      };
      calls.push(call);
      return { ...meta, output: await respond(call) };
    },
  );
  return {
    analyse,
    calls,
    of: (role: Role) => calls.filter((c) => c.role === role),
    // Replace the answer for some calls and keep the rest.
    override(change: (call: Call, fallback: Respond) => unknown) {
      const previous = respond;
      respond = (call) => change(call, previous);
    },
  };
}
export const modelMeta = meta;
