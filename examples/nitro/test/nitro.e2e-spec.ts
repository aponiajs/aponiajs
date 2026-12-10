import { expect, test } from "bun:test";
import { createApplication, send } from "./application.ts";

test("adapts an H3-booted application to the Nitro server handler", async () => {
  const { application, handler } = await createApplication();

  expect(application.platform).toBe("h3");

  const response = await send(handler, "/nitro-api");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "running on nitro" });

  await application.close();
});

test("answers an unmatched route with 404 through the Nitro handler", async () => {
  const { application, handler } = await createApplication();

  const response = await send(handler, "/no-such-route");
  expect(response.status).toBe(404);

  await application.close();
});
