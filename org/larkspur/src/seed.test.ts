import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Tuple, WRITE_BATCH, writeTuples } from "./index.ts";

const tuples = (n: number): Tuple[] =>
  Array.from({ length: n }, (_, i) => ({
    user: `user:u${i}`,
    relation: "member",
    object: "group:g",
  }));

describe("writeTuples", () => {
  it("sends at most one batch limit of tuples per request", async () => {
    const sizes: number[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sizes.push(JSON.parse(init.body as string).writes.tuple_keys.length);
      return new Response("{}");
    }) as unknown as typeof fetch;
    await writeTuples("http://fga", "s1", tuples(WRITE_BATCH * 2 + 5), fetchImpl);
    assert.deepEqual(sizes, [WRITE_BATCH, WRITE_BATCH, 5]);
  });

  it("fails loudly when openfga rejects a write", async () => {
    const fetchImpl = (async () =>
      new Response("bad tuple", { status: 400 })) as unknown as typeof fetch;
    await assert.rejects(writeTuples("http://fga", "s1", tuples(1), fetchImpl), /400 bad tuple/);
  });
});
