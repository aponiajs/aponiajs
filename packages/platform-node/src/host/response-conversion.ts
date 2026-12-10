import type { ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

/**
 * Writes a framework `Response` out through a Node response.
 *
 * The body streams out through `pipeline` rather than being buffered, so a
 * large or streaming answer flows to the client as it is produced. `set-cookie`
 * values are written one header each — joining them would merge the cookies —
 * while every other repeated header arrives already joined by `Headers`.
 * `HEAD`, `204`, and `304` answers carry no body, whatever the response
 * states.
 *
 * A client that disconnects mid-stream ends the pipeline with an error; that
 * error is the client's departure, not a framework failure, so it is swallowed
 * and the socket is destroyed instead of answering twice.
 *
 * @param response - The response the application built.
 * @param outgoing - The Node response to write through.
 * @param method - The request method, so a `HEAD` answer carries no body.
 */
export async function writeResponse(
  response: Response,
  outgoing: ServerResponse,
  method: string,
): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  const setCookie = response.headers.getSetCookie();
  if (setCookie.length > 0) {
    headers["set-cookie"] = setCookie;
  }
  for (const [name, value] of response.headers) {
    if (name === "set-cookie") {
      continue;
    }
    headers[name] = value;
  }
  if (response.statusText === "") {
    outgoing.writeHead(response.status, headers);
  } else {
    outgoing.writeHead(response.status, response.statusText, headers);
  }
  if (
    response.body === null ||
    method === "HEAD" ||
    response.status === 204 ||
    response.status === 304
  ) {
    outgoing.end();
    return;
  }
  try {
    await pipeline(Readable.fromWeb(response.body), outgoing);
  } catch {
    if (!outgoing.writableEnded) {
      outgoing.destroy();
    }
  }
}
