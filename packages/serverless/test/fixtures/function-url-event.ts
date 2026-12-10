import type { LambdaFunctionUrlEvent } from "../../src/interfaces/lambda.interface.ts";

/**
 * A real Lambda Function URL event. Function URLs follow the API Gateway HTTP
 * API payload format 2.0, with the sentinel `routeKey` and `stage` of
 * `"$default"` for the keys no Function URL uses. The values follow the
 * Function URL documentation's example event.
 */
export const functionUrlEvent: LambdaFunctionUrlEvent = {
  version: "2.0",
  routeKey: "$default",
  rawPath: "/hello",
  rawQueryString: "name=ada",
  headers: {
    "sec-fetch-mode": "navigate",
    "x-amzn-tls-version": "TLSv1.2",
    "sec-fetch-site": "cross-site",
    "accept-language": "en-US,en;q=0.9",
    "x-forwarded-proto": "https",
    "x-forwarded-port": "443",
    "x-forwarded-for": "72.12.164.125",
    "sec-fetch-user": "?1",
    accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "x-amzn-trace-id": "Root=1-62ea7f0d-7c9f5b3a6e8d4c2a1b3c4d5e",
    host: "abcdefg.lambda-url.us-east-1.on.aws",
    "upgrade-insecure-requests": "1",
    "sec-fetch-dest": "document",
    "user-agent":
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36",
    "accept-encoding": "gzip, deflate, br",
  },
  requestContext: {
    accountId: "123456789012",
    apiId: "abcdefg",
    domainName: "abcdefg.lambda-url.us-east-1.on.aws",
    domainPrefix: "abcdefg",
    http: {
      method: "GET",
      path: "/hello",
      protocol: "HTTP/1.1",
      sourceIp: "72.12.164.125",
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.0.0 Safari/537.36",
    },
    requestId: "a1b2c3d4-5678-90ab-cdef-1234567890ab",
    routeKey: "$default",
    stage: "$default",
    time: "05/Aug/2022:08:14:39 +0000",
    timeEpoch: 1659682479000,
  },
  isBase64Encoded: false,
};
