import { defineConfiguration } from "@aponiajs/common";
import { z } from "zod";

/**
 * The metadata the OpenAPI document declares for this application.
 *
 * The defaults are this application's own declaration: the document's
 * `title` and `version` are required, and the framework never invents
 * them. Override them from the environment with `OPENAPI_TITLE`,
 * `OPENAPI_VERSION`, and `OPENAPI_DESCRIPTION`.
 */
export const OpenApiConfig = defineConfiguration(
  z
    .object({
      OPENAPI_TITLE: z.string().min(1).default("Basic example"),
      OPENAPI_VERSION: z.string().min(1).default("1.0.0"),
      OPENAPI_DESCRIPTION: z.string().default("The minimal AponiaJS application."),
    })
    .transform(({ OPENAPI_TITLE, OPENAPI_VERSION, OPENAPI_DESCRIPTION }) => ({
      info: {
        title: OPENAPI_TITLE,
        version: OPENAPI_VERSION,
        description: OPENAPI_DESCRIPTION,
      },
    })),
  "openapi.basic",
);
