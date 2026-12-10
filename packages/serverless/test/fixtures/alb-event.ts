import type { LambdaAlbEvent } from "../../src/interfaces/lambda.interface.ts";

/**
 * A real Application Load Balancer target event, in the shape the load
 * balancer sends: `requestContext.elb.targetGroupArn` identifies the target
 * group, `httpMethod` and `path` carry the request line, and headers and
 * query strings travel in both single- and multi-value fields when
 * multi-value headers are enabled on the target group.
 *
 * The values follow the Application Load Balancer documentation's example
 * event, with one addition: the `x-multi` header carries two values, so the
 * mapper's multi-value handling is covered by the same fixture.
 */
export const albEvent: LambdaAlbEvent = {
  requestContext: {
    elb: {
      targetGroupArn:
        "arn:aws:elasticloadbalancing:us-east-2:123456789012:targetgroup/lambda-279XGJDqGZ5rsrHC2Fjr/49e9d65c45c6791a",
    },
  },
  httpMethod: "GET",
  path: "/lambda/alb",
  multiValueQueryStringParameters: { query: ["1234ABCD", "5678EFGH"] },
  multiValueHeaders: {
    accept: ["text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"],
    "accept-encoding": ["gzip"],
    "accept-language": ["en-US,en;q=0.9"],
    connection: ["keep-alive"],
    host: ["lambda-alb-1234567890.us-east-2.elb.amazonaws.com"],
    "upgrade-insecure-requests": ["1"],
    "user-agent": ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)"],
    "x-amzn-trace-id": ["Root=1-5c536348-3d68384673bf456733970131"],
    "x-forwarded-for": ["72.12.164.125"],
    "x-forwarded-port": ["80"],
    "x-forwarded-proto": ["http"],
    "x-multi": ["one", "two"],
  },
  headers: {
    host: "lambda-alb-1234567890.us-east-2.elb.amazonaws.com",
    "x-forwarded-for": "72.12.164.125",
    "x-forwarded-proto": "http",
    "x-forwarded-port": "80",
  },
  body: "",
  isBase64Encoded: false,
};
