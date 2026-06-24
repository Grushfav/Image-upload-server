/**
 * One-time script to configure Backblaze B2 CORS for browser direct uploads.
 * Usage: node scripts/setup-b2-cors.mjs
 */
const B2_KEY_ID = process.env.B2_KEY_ID;
const B2_APPLICATION_KEY = process.env.B2_APPLICATION_KEY;
const BUCKET_ID = process.env.B2_BUCKET_ID ?? "ae6a4dbfdc25e8a09ce7051c";

const ALLOWED_ORIGINS = [
  "https://image-upload-server.grushfav.workers.dev",
  "http://localhost:8787",
  "http://127.0.0.1:8787",
];

const CORS_RULES = [
  {
    corsRuleName: "allowBrowserUploads",
    allowedOrigins: ALLOWED_ORIGINS,
    allowedOperations: ["s3_put", "s3_get", "s3_head"],
    allowedHeaders: ["*"],
    exposeHeaders: ["etag", "x-amz-request-id", "x-amz-version-id"],
    maxAgeSeconds: 3600,
  },
];

if (!B2_KEY_ID || !B2_APPLICATION_KEY) {
  console.error("Set B2_KEY_ID and B2_APPLICATION_KEY environment variables.");
  process.exit(1);
}

const basic = Buffer.from(`${B2_KEY_ID}:${B2_APPLICATION_KEY}`).toString("base64");

const authResponse = await fetch(
  "https://api.backblazeb2.com/b2api/v2/b2_authorize_account",
  { headers: { Authorization: `Basic ${basic}` } },
);

if (!authResponse.ok) {
  console.error("Authorization failed:", await authResponse.text());
  process.exit(1);
}

const auth = await authResponse.json();

const updateResponse = await fetch(`${auth.apiUrl}/b2api/v2/b2_update_bucket`, {
  method: "POST",
  headers: {
    Authorization: auth.authorizationToken,
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    accountId: auth.accountId,
    bucketId: BUCKET_ID,
    corsRules: CORS_RULES,
  }),
});

const result = await updateResponse.json();

if (!updateResponse.ok) {
  console.error("Failed to update bucket CORS:", result);
  process.exit(1);
}

console.log("CORS updated for bucket:", result.bucketName);
console.log(JSON.stringify(result.corsRules, null, 2));
