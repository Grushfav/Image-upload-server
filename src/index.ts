import {
  createPresignedUploadUrl,
  normalizeContentType,
  validateImageUpload,
  validatePrefix,
} from "./presign";

type UploadUrlRequest = {
  contentType?: string;
  contentLength?: number;
  prefix?: string;
};

function parseAllowedOrigins(value: string): string[] {
  return value
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function corsHeaders(request: Request, allowedOrigins: string[]): HeadersInit {
  const origin = request.headers.get("Origin");
  const allowAll = allowedOrigins.includes("*");
  const isAllowed =
    allowAll || (origin !== null && allowedOrigins.includes(origin));

  if (!isAllowed) {
    return {};
  }

  return {
    "Access-Control-Allow-Origin": allowAll ? "*" : origin!,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  });
}

function unauthorized(): Response {
  return jsonResponse({ error: "Unauthorized" }, 401);
}

function serviceUnavailable(message: string): Response {
  return jsonResponse({ error: message }, 503);
}

function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);

  if (aBytes.length !== bBytes.length) {
    return false;
  }

  let mismatch = 0;
  for (let i = 0; i < aBytes.length; i++) {
    mismatch |= aBytes[i]! ^ bBytes[i]!;
  }

  return mismatch === 0;
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return null;
  }

  const token = header.slice("Bearer ".length).trim();
  return token || null;
}

function isAuthorized(request: Request, apiKey: string): boolean {
  const token = extractBearerToken(request);
  if (!token) {
    return false;
  }

  return timingSafeEqual(token, apiKey);
}

async function handleUploadUrlRequest(
  request: Request,
  env: Env,
  cors: HeadersInit,
): Promise<Response> {
  let body: UploadUrlRequest;

  try {
    body = (await request.json()) as UploadUrlRequest;
  } catch {
    return jsonResponse({ error: "Invalid JSON body." }, 400, cors);
  }

  const rawContentType = body.contentType?.trim();
  const contentLength = body.contentLength;
  const maxBytes = Number.parseInt(env.MAX_UPLOAD_BYTES, 10) || 10_485_760;

  if (!rawContentType) {
    return jsonResponse({ error: "contentType is required." }, 400, cors);
  }

  const prefixError = validatePrefix(body.prefix);
  if (prefixError) {
    return jsonResponse({ error: prefixError }, 400, cors);
  }

  const validationError = validateImageUpload(
    rawContentType,
    contentLength ?? NaN,
    maxBytes,
  );
  if (validationError) {
    return jsonResponse({ error: validationError }, 400, cors);
  }

  try {
    const result = await createPresignedUploadUrl(env, {
      contentType: normalizeContentType(rawContentType),
      contentLength: contentLength!,
      prefix: body.prefix,
    });

    return jsonResponse(
      {
        key: result.key,
        uploadUrl: result.uploadUrl,
        publicUrl: result.publicUrl,
        expiresIn: result.expiresIn,
        method: "PUT",
        headers: result.headers,
      },
      200,
      cors,
    );
  } catch (error) {
    console.error("Failed to create presigned URL", error);
    return jsonResponse({ error: "Failed to create upload URL." }, 500, cors);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);
    const cors = corsHeaders(request, allowedOrigins);
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return jsonResponse({ ok: true }, 200, cors);
    }

    if (url.pathname === "/upload-url" && request.method === "POST") {
      if (!env.UPLOAD_API_KEY) {
        return serviceUnavailable("UPLOAD_API_KEY is not configured.");
      }

      if (!isAuthorized(request, env.UPLOAD_API_KEY)) {
        return unauthorized();
      }

      return handleUploadUrlRequest(request, env, cors);
    }

    if (request.method === "GET") {
      const assetPath =
        url.pathname === "/" || url.pathname === "/test"
          ? "/index.html"
          : url.pathname;
      return env.ASSETS.fetch(new URL(assetPath, request.url));
    }

    return jsonResponse({ error: "Not found" }, 404, cors);
  },
} satisfies ExportedHandler<Env>;
