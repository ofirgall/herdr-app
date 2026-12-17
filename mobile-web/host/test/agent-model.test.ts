import { expect, test } from "vitest";
import { parentsOf } from "@herdr/agent-model/space-meta.js";

// The shared package resolves through node_modules/@herdr/agent-model, with its generated types.
test("imports the shared agent-model package", () => {
  expect(parentsOf({ v: 1, spaces: { b: { parent: "a" } } })).toEqual({ b: "a" });
});
