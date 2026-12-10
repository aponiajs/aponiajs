import { expect, test } from "bun:test";
import { createApplication, send } from "./application.ts";

test("serves a decorated route on the Node platform", async () => {
  const application = await createApplication();
  const response = await send(application, "/greetings/ada");

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ message: "hello ada" });
  expect(application.platform).toBe("node");

  await application.close();
});

test("serves the same route over a real Node listener", async () => {
  const application = await createApplication();
  try {
    await application.listen(0);
    const response = await fetch(`${application.getUrl()}/api/greetings/ada`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ message: "hello ada" });
    expect(application.getHttpServer()).not.toBeUndefined();
  } finally {
    await application.close();
  }
});
