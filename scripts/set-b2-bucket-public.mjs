/**
 * Set Backblaze bucket to allPublic so uploaded images are viewable by URL.
 * Usage: node scripts/set-b2-bucket-public.mjs
 */
const B2_KEY_ID = process.env.B2_KEY_ID;
const B2_APPLICATION_KEY = process.env.B2_APPLICATION_KEY;
const BUCKET_ID = process.env.B2_BUCKET_ID ?? "ae6a4dbfdc25e8a09ce7051c";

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
    bucketType: "allPublic",
  }),
});

const result = await updateResponse.json();

if (!updateResponse.ok) {
  console.error("Failed to update bucket:", result);
  process.exit(1);
}

console.log("Bucket updated:", result.bucketName, "->", result.bucketType);
