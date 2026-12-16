import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { Readable } from "node:stream";

const NO_BODY_STATUSES = new Set([101, 103, 204, 205, 304]);

/** Like fetch, but honors a Host header and never follows redirects. Bodies must be strings. */
export const fetchWithHost: typeof fetch = (input, init = {}) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      reject(new TypeError(`unsupported protocol ${url.protocol}`));
      return;
    }
    if (init.body !== undefined && init.body !== null && typeof init.body !== "string") {
      reject(new TypeError("body must be a string"));
      return;
    }
    const send = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = send(
      url,
      {
        method: init.method ?? "GET",
        headers: Object.fromEntries(new Headers(init.headers)),
        signal: init.signal ?? undefined,
      },
      (res) => {
        const headers = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          headers.append(res.rawHeaders[i] as string, res.rawHeaders[i + 1] as string);
        }
        const status = res.statusCode ?? 502;
        resolve(
          new Response(NO_BODY_STATUSES.has(status) ? null : Readable.toWeb(res), {
            status,
            headers,
          }),
        );
      },
    );
    req.on("error", reject);
    req.end(init.body ?? undefined);
  });
