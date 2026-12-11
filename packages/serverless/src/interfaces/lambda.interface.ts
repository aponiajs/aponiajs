/** The application shape an adapter needs: one Request in, one Response out. */
export interface ServerlessApplication {
  handle(request: Request): Response | Promise<Response>;
}

/** The headers an API Gateway event carries, whichever payload version it uses. */
export interface LambdaHeaders {
  readonly [name: string]: string | undefined;
}

/**
 * An API Gateway HTTP API (payload 2.0) proxy event.
 *
 * Only the fields this adapter reads are declared; an event may carry more.
 */
export interface LambdaHttpEventV2 {
  readonly version: "2.0";
  readonly rawPath: string;
  readonly rawQueryString?: string;
  readonly cookies?: readonly string[];
  readonly headers?: LambdaHeaders;
  readonly requestContext: { readonly http: { readonly method: string } };
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
}

/**
 * An API Gateway REST API (payload 1.0) proxy event.
 *
 * Only the fields this adapter reads are declared; an event may carry more.
 */
export interface LambdaHttpEventV1 {
  readonly httpMethod: string;
  readonly path: string;
  readonly headers?: LambdaHeaders;
  readonly multiValueHeaders?: Readonly<Record<string, readonly string[] | undefined>>;
  readonly queryStringParameters?: LambdaHeaders;
  readonly multiValueQueryStringParameters?: Readonly<
    Record<string, readonly string[] | undefined>
  >;
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
}

/**
 * An Application Load Balancer target event.
 *
 * Only the fields this adapter reads are declared; an event may carry more.
 * The envelope is the payload 1.0 shape: `httpMethod`, `path`, single- and
 * multi-value headers and query strings. What sets it apart is
 * `requestContext.elb.targetGroupArn` — that field is how the adapter tells an
 * ALB event from an API Gateway REST API event.
 */
export interface LambdaAlbEvent {
  readonly requestContext: { readonly elb: { readonly targetGroupArn: string } };
  readonly httpMethod: string;
  readonly path: string;
  readonly headers?: LambdaHeaders;
  readonly multiValueHeaders?: Readonly<Record<string, readonly string[] | undefined>>;
  readonly queryStringParameters?: LambdaHeaders;
  readonly multiValueQueryStringParameters?: Readonly<
    Record<string, readonly string[] | undefined>
  >;
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
}

/**
 * A Lambda Function URL event.
 *
 * Function URLs follow the API Gateway HTTP API payload format 2.0, with the
 * sentinel `routeKey` and `stage` of `"$default"` for the keys no Function URL
 * uses. Only the fields this adapter reads are declared; an event may carry
 * more.
 */
export interface LambdaFunctionUrlEvent {
  readonly version: "2.0";
  readonly routeKey: "$default";
  readonly rawPath: string;
  readonly rawQueryString?: string;
  readonly cookies?: readonly string[];
  readonly headers?: LambdaHeaders;
  readonly requestContext: {
    readonly http: {
      readonly method: string;
      readonly path?: string;
      readonly protocol?: string;
      readonly sourceIp?: string;
      readonly userAgent?: string;
    };
    readonly routeKey: "$default";
    readonly stage: "$default";
    readonly requestId?: string;
    readonly accountId?: string;
    readonly apiId?: string;
    readonly domainName?: string;
    readonly domainPrefix?: string;
    readonly time?: string;
    readonly timeEpoch?: number;
  };
  readonly body?: string;
  readonly isBase64Encoded?: boolean;
}

/** Every proxy event shape this adapter answers. */
export type LambdaHttpEvent =
  | LambdaHttpEventV2
  | LambdaFunctionUrlEvent
  | LambdaHttpEventV1
  | LambdaAlbEvent;

/** A payload 2.0 proxy result. */
export interface LambdaHttpResultV2 {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly cookies?: readonly string[];
  readonly body: string;
  readonly isBase64Encoded: boolean;
}

/** A payload 1.0 proxy result. */
export interface LambdaHttpResultV1 {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly multiValueHeaders?: Readonly<Record<string, readonly string[]>>;
  readonly body: string;
  readonly isBase64Encoded: boolean;
}

/**
 * The result an Application Load Balancer target returns.
 *
 * ALB accepts the payload 1.0 shape. It also accepts an optional
 * `statusDescription` (for example `"200 OK"`); this adapter does not set it,
 * so the result is identical to the payload 1.0 result.
 */
export type LambdaHttpResultAlb = LambdaHttpResultV1;

/** The result an adapter returns to API Gateway or an Application Load Balancer. */
export type LambdaHttpResult = LambdaHttpResultV2 | LambdaHttpResultV1;

/** The handler AWS Lambda invokes. */
export type LambdaHandler<TEvent extends LambdaHttpEvent = LambdaHttpEvent> = (
  event: TEvent,
  context?: unknown,
) => Promise<LambdaHttpResult>;

/**
 * Metadata a streaming response carries before its first body chunk: the
 * status, the single-value headers, and the cookies. This is the metadata
 * shape `awslambda.HttpResponseStream.from` takes, and it is the same for
 * every trigger — for ALB the Lambda runtime turns the `cookies` array into
 * `set-cookie` headers on the way out.
 */
export interface LambdaStreamingMetadata {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly cookies?: readonly string[];
}

/**
 * The writable the Lambda runtime hands a streaming handler. This is the
 * minimal structural subset of a Node.js `Writable` the streaming path uses:
 * write chunks, then end the stream.
 */
export interface LambdaResponseStream {
  write(chunk: Uint8Array | string): boolean;
  end(): void;
}

/**
 * A streaming handler: it writes its response to the stream instead of
 * returning a result object. The handler returns once the whole body has been
 * written; the client sees the first chunk as soon as it is written, before
 * the handler returns.
 */
export type LambdaStreamingHandler<TEvent extends LambdaHttpEvent = LambdaHttpEvent> = (
  event: TEvent,
  responseStream: LambdaResponseStream,
  context?: unknown,
) => Promise<void>;

/**
 * The Lambda Node.js runtime's response-streaming entry points — the
 * `awslambda` global. `streamifyResponse` wraps a handler so Lambda invokes
 * it with a response stream; `HttpResponseStream.from` attaches the response
 * metadata to that stream before the first body chunk is written.
 */
export interface LambdaStreamingRuntime {
  readonly streamifyResponse: <TEvent extends LambdaHttpEvent>(
    handler: LambdaStreamingHandler<TEvent>,
  ) => LambdaStreamingHandler<TEvent>;
  readonly HttpResponseStream: {
    readonly from: (
      responseStream: LambdaResponseStream,
      metadata: LambdaStreamingMetadata,
    ) => LambdaResponseStream;
  };
}

/** Options for {@link createStreamingLambdaHandler}. */
export interface CreateStreamingLambdaHandlerOptions {
  /**
   * The response-streaming runtime. Defaults to the `awslambda` global of the
   * Lambda Node.js runtime when it is present. Pass an explicit runtime to
   * run the streaming handler outside Lambda — tests pass a recording fake.
   */
  readonly runtime?: LambdaStreamingRuntime;
}
