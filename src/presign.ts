import { AwsClient } from "aws4fetch";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/heic",
  "image/heif",
]);

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heif": "heif",
};

export type PresignInput = {
  contentType: string;
  contentLength: number;
  prefix?: string;
};

export type PresignResult = {
  key: string;
  uploadUrl: string;
  publicUrl: string;
  expiresIn: number;
  headers: Record<string, string>;
};

export function normalizeContentType(contentType: string): string {
  return contentType.split(";")[0]?.trim().toLowerCase() ?? "";
}

export function validatePrefix(prefix: string | undefined): string | null {
  if (prefix === undefined || prefix === "") {
    return null;
  }

  const cleaned = prefix.replace(/^\/+|\/+$/g, "").replace(/\.\./g, "");
  if (!cleaned) {
    return "prefix cannot be empty.";
  }

  if (!/^[a-zA-Z0-9/_-]+$/.test(cleaned)) {
    return "prefix may only contain letters, numbers, /, _, and -.";
  }

  return null;
}

export function validateImageUpload(
  contentType: string,
  contentLength: number,
  maxBytes: number,
): string | null {
  const normalizedType = normalizeContentType(contentType);

  if (!normalizedType) {
    return "contentType is required.";
  }

  if (!ALLOWED_IMAGE_TYPES.has(normalizedType)) {
    return "Unsupported content type. Allowed: JPEG, PNG, WebP, GIF, AVIF, HEIC.";
  }

  if (!Number.isInteger(contentLength) || contentLength <= 0) {
    return "contentLength must be a positive integer.";
  }

  if (contentLength > maxBytes) {
    return `File exceeds maximum size of ${maxBytes} bytes.`;
  }

  return null;
}

export function buildObjectKey(
  contentType: string,
  prefix?: string,
): string {
  const normalizedType = normalizeContentType(contentType);
  const extension = EXTENSION_BY_TYPE[normalizedType] ?? "bin";
  const id = crypto.randomUUID();
  const date = new Date().toISOString().slice(0, 10);
  const safePrefix = prefix
    ?.replace(/^\/+|\/+$/g, "")
    .replace(/\.\./g, "")
    .replace(/\/+/g, "/");
  const parts = [safePrefix, date, `${id}.${extension}`].filter(Boolean);
  return parts.join("/");
}

function encodeObjectKey(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

export function getB2ObjectUrl(
  bucket: string,
  region: string,
  key: string,
): string {
  return `https://${bucket}.s3.${region}.backblazeb2.com/${encodeObjectKey(key)}`;
}

export async function createPresignedUploadUrl(
  env: {
    B2_KEY_ID: string;
    B2_APPLICATION_KEY: string;
    B2_REGION: string;
    B2_BUCKET: string;
    UPLOAD_URL_TTL_SECONDS: string;
  },
  input: PresignInput,
): Promise<PresignResult> {
  const key = buildObjectKey(input.contentType, input.prefix);
  const normalizedType = normalizeContentType(input.contentType);
  const expiresIn = Number.parseInt(env.UPLOAD_URL_TTL_SECONDS, 10) || 3600;
  const objectUrl = new URL(getB2ObjectUrl(env.B2_BUCKET, env.B2_REGION, key));
  objectUrl.searchParams.set("X-Amz-Expires", String(expiresIn));

  const client = new AwsClient({
    accessKeyId: env.B2_KEY_ID,
    secretAccessKey: env.B2_APPLICATION_KEY,
    service: "s3",
    region: env.B2_REGION,
  });

  const headers: Record<string, string> = {
    "Content-Type": normalizedType,
    "Content-Length": String(input.contentLength),
  };

  const signed = await client.sign(
    new Request(objectUrl.toString(), {
      method: "PUT",
      headers,
    }),
    {
      aws: {
        signQuery: true,
        allHeaders: true,
      },
    },
  );

  return {
    key,
    uploadUrl: signed.url,
    publicUrl: getB2ObjectUrl(env.B2_BUCKET, env.B2_REGION, key),
    expiresIn,
    headers,
  };
}
