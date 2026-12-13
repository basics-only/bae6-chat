import type { Tuple } from "./tuples.ts";

export const WRITE_BATCH = 100;
const WRITE_TIMEOUT_MS = 10_000;
const ERROR_BODY_CHARS = 300;

export async function writeTuples(
  apiUrl: string,
  storeId: string,
  tuples: Tuple[],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  for (let i = 0; i < tuples.length; i += WRITE_BATCH) {
    const res = await fetchImpl(`${apiUrl}/stores/${storeId}/write`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        writes: { tuple_keys: tuples.slice(i, i + WRITE_BATCH), on_duplicate: "ignore" },
      }),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, ERROR_BODY_CHARS);
      throw new Error(`openfga write failed at tuple ${i}: ${res.status} ${body}`);
    }
  }
}
