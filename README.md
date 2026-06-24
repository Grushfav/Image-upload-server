# Image Upload Server (Cloudflare Worker)

A Cloudflare Worker that issues **presigned Backblaze B2 URLs** so clients upload images **directly to your bucket** — your application server never receives the file bytes.

**Production URL:** `https://image-upload-server.grushfav.workers.dev`

**Test UI:** open the production URL (or `http://localhost:8787` locally) in a browser to simulate the full upload flow.

## How it works

```mermaid
sequenceDiagram
  participant App as Your App
  participant Worker as Cloudflare Worker
  participant B2 as Backblaze B2

  App->>Worker: POST /upload-url (metadata + API key)
  Worker->>App: presigned PUT URL + publicUrl
  App->>B2: PUT file directly to Backblaze
  B2->>App: 200 OK
  App->>App: Save publicUrl (email, DB, etc.)
```

1. Your app asks the Worker for an upload URL (metadata only — no file bytes).
2. The Worker validates the request and returns a time-limited presigned PUT URL.
3. Your app (or browser) uploads the file **directly to B2**.
4. Use the returned `publicUrl` wherever you need the image (email HTML, database, etc.).

---

## Setup

### 1. Backblaze B2

1. Create a **B2 bucket** (or use an existing one).
2. Create an **Application Key** scoped to that bucket (`readFiles`, `writeFiles`, `listFiles`).
3. Note your **key ID**, **application key**, **bucket name**, **bucket ID**, and **region** (shown as the S3 endpoint, e.g. `s3.us-east-005.backblazeb2.com` → region is `us-east-005`).
4. For email images or any public URL access, set the bucket type to **Public** (`allPublic`):

```bash
B2_KEY_ID=... B2_APPLICATION_KEY=... node scripts/set-b2-bucket-public.mjs
```

5. Configure **CORS** so browser uploads work:

```bash
B2_KEY_ID=... B2_APPLICATION_KEY=... node scripts/setup-b2-cors.mjs
```

Or configure manually in the B2 console:

```json
{
  "corsRuleName": "allowBrowserUploads",
  "allowedOrigins": [
    "https://image-upload-server.grushfav.workers.dev",
    "https://your-app.com",
    "http://localhost:8787"
  ],
  "allowedHeaders": ["*"],
  "allowedOperations": ["s3_put", "s3_get", "s3_head"],
  "maxAgeSeconds": 3600
}
```

### 2. Worker configuration

Edit `wrangler.jsonc`:

| Variable | Description |
|----------|-------------|
| `B2_REGION` | B2 region, e.g. `us-east-005` |
| `B2_BUCKET` | Your bucket name |
| `MAX_UPLOAD_BYTES` | Max file size (default `10485760` = 10 MB) |
| `UPLOAD_URL_TTL_SECONDS` | Presigned URL lifetime (default `3600`) |
| `ALLOWED_ORIGINS` | Comma-separated origins for CORS, or `*` |

Set secrets (never commit these):

```bash
wrangler login
wrangler secret put B2_KEY_ID
wrangler secret put B2_APPLICATION_KEY
wrangler secret put UPLOAD_API_KEY
```

`UPLOAD_API_KEY` is **required**. Every `POST /upload-url` request must include:

```
Authorization: Bearer YOUR_API_KEY
```

For local development, copy `.dev.vars.example` to `.dev.vars` and fill in values.

### 3. Deploy

```bash
npm install
npm run dev      # local at http://localhost:8787
npm run deploy   # deploy to Cloudflare
```

---

## API

### `POST /upload-url`

Request a presigned upload URL.

**Headers** (required):

```
Authorization: Bearer YOUR_API_KEY
Content-Type: application/json
```

**Body:**

```json
{
  "contentType": "image/jpeg",
  "contentLength": 245678,
  "prefix": "email"
}
```

| Field | Required | Description |
|-------|----------|-------------|
| `contentType` | yes | MIME type (`image/jpeg`, `image/png`, etc.) |
| `contentLength` | yes | Exact file size in bytes (enforced by the signature) |
| `prefix` | no | Optional folder prefix, e.g. `email`, `avatars` |

**Response:**

```json
{
  "key": "email/2026-06-24/uuid.jpg",
  "uploadUrl": "https://email-serv-img.s3.us-east-005.backblazeb2.com/...",
  "publicUrl": "https://email-serv-img.s3.us-east-005.backblazeb2.com/email/...",
  "expiresIn": 3600,
  "method": "PUT",
  "headers": {
    "Content-Type": "image/jpeg",
    "Content-Length": "245678"
  }
}
```

Send a **PUT** to `uploadUrl` with exactly the returned `headers`.

### `GET /health`

Returns `{ "ok": true }`.

### Quick reference

| Endpoint | Who calls it | Auth |
|----------|--------------|------|
| `POST /upload-url` | Your backend (recommended) or proxied from frontend | `Authorization: Bearer YOUR_API_KEY` |
| `PUT {uploadUrl}` | Your server or browser | Headers from Worker response |
| `GET {publicUrl}` | Anyone (public bucket) | None |

---

## Integrating in your other apps

There are two integration patterns. **Pattern A is recommended** for most apps because it keeps the API key on your server.

### Pattern A — Backend upload (recommended)

Your server holds the API key, gets the presigned URL, uploads the file, and returns `publicUrl` to the client.

```mermaid
sequenceDiagram
  participant Client
  participant YourServer as Your App Server
  participant Worker as Cloudflare Worker
  participant B2 as Backblaze B2

  Client->>YourServer: POST /api/upload (file)
  YourServer->>Worker: POST /upload-url
  Worker->>YourServer: presigned URL + publicUrl
  YourServer->>B2: PUT file
  YourServer->>Client: { imageUrl: publicUrl }
```

#### 1. Add environment variables to your app

```env
IMAGE_UPLOAD_WORKER_URL=https://image-upload-server.grushfav.workers.dev
IMAGE_UPLOAD_API_KEY=your_upload_api_key
```

Never expose `IMAGE_UPLOAD_API_KEY` in frontend code or client bundles.

#### 2. Node.js / Express

```javascript
async function getUploadUrl(contentType, contentLength, prefix = "email") {
  const res = await fetch(`${process.env.IMAGE_UPLOAD_WORKER_URL}/upload-url`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.IMAGE_UPLOAD_API_KEY}`,
    },
    body: JSON.stringify({ contentType, contentLength, prefix }),
  });

  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error || "Failed to get upload URL");
  }

  return res.json();
}

async function uploadImageBuffer(buffer, contentType, prefix = "email") {
  const { uploadUrl, headers, publicUrl, key } = await getUploadUrl(
    contentType,
    buffer.length,
    prefix,
  );

  const uploadRes = await fetch(uploadUrl, {
    method: "PUT",
    headers,
    body: buffer,
  });

  if (!uploadRes.ok) {
    throw new Error(`B2 upload failed: ${uploadRes.status}`);
  }

  return { publicUrl, key };
}

// Example route
app.post("/api/email/with-image", upload.single("image"), async (req, res) => {
  const { publicUrl, key } = await uploadImageBuffer(
    req.file.buffer,
    req.file.mimetype,
    "email",
  );

  await sendEmail({
    to: req.body.to,
    html: `<p>Hello!</p><img src="${publicUrl}" alt="Image" />`,
  });

  res.json({ success: true, imageUrl: publicUrl, key });
});
```

#### 3. Python / FastAPI

```python
import os
import httpx

WORKER_URL = os.environ["IMAGE_UPLOAD_WORKER_URL"]
API_KEY = os.environ["IMAGE_UPLOAD_API_KEY"]

async def upload_image(file_bytes: bytes, content_type: str, prefix: str = "email") -> dict:
    async with httpx.AsyncClient() as client:
        presign = await client.post(
            f"{WORKER_URL}/upload-url",
            headers={
                "Authorization": f"Bearer {API_KEY}",
                "Content-Type": "application/json",
            },
            json={
                "contentType": content_type,
                "contentLength": len(file_bytes),
                "prefix": prefix,
            },
        )
        presign.raise_for_status()
        data = presign.json()

        upload = await client.put(
            data["uploadUrl"],
            headers=data["headers"],
            content=file_bytes,
        )
        upload.raise_for_status()

        return {
            "publicUrl": data["publicUrl"],
            "key": data["key"],
        }
```

#### 4. What to store after upload

Save the `publicUrl` — that is the permanent image link:

```javascript
{
  emailId: "abc123",
  imageUrl: publicUrl,
  imageKey: key,        // optional — useful for deletion
  uploadedAt: new Date(),
}
```

Use in email HTML:

```html
<img src="https://email-serv-img.s3.us-east-005.backblazeb2.com/email/2026-06-24/uuid.png" />
```

---

### Pattern B — Browser uploads directly

Use this when you want the file to **never pass through your server** (less bandwidth/load on your app). Your backend only proxies the presigned URL request so the API key stays secret.

```mermaid
sequenceDiagram
  participant Browser
  participant YourServer as Your App Server
  participant Worker as Cloudflare Worker
  participant B2 as Backblaze B2

  Browser->>YourServer: POST /api/image/upload-url
  YourServer->>Worker: POST /upload-url (API key)
  Worker->>YourServer: presigned URL
  YourServer->>Browser: uploadUrl + headers + publicUrl
  Browser->>B2: PUT file directly
  Browser->>YourServer: save publicUrl
```

#### Backend — proxy the URL request only

```javascript
app.post("/api/image/upload-url", async (req, res) => {
  const { contentType, contentLength, prefix } = req.body;

  const workerRes = await fetch(
    `${process.env.IMAGE_UPLOAD_WORKER_URL}/upload-url`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.IMAGE_UPLOAD_API_KEY}`,
      },
      body: JSON.stringify({ contentType, contentLength, prefix }),
    },
  );

  res.status(workerRes.status).json(await workerRes.json());
});
```

#### Frontend — React / vanilla JS

```javascript
async function uploadImage(file, prefix = "email") {
  // Step 1: Get presigned URL from YOUR backend (not the Worker directly)
  const presignRes = await fetch("/api/image/upload-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contentType: file.type,
      contentLength: file.size,
      prefix,
    }),
  });

  const payload = await presignRes.json();
  if (!presignRes.ok) {
    throw new Error(payload.error || "Failed to get upload URL");
  }

  // Step 2: Upload directly to Backblaze
  const uploadRes = await fetch(payload.uploadUrl, {
    method: "PUT",
    headers: payload.headers,
    body: file,
  });

  if (!uploadRes.ok) {
    throw new Error("Upload to B2 failed");
  }

  return payload.publicUrl;
}

// Usage
const file = document.querySelector("input[type=file]").files[0];
const imageUrl = await uploadImage(file, "email");
console.log("Uploaded:", imageUrl);
```

If your app runs on a domain other than the Worker URL, add that origin to B2 CORS (see `scripts/setup-b2-cors.mjs`).

---

## Organizing uploads across apps

Use different `prefix` values per app or feature:

| App / feature | Suggested prefix | Example key |
|---------------|------------------|-------------|
| Email service | `email` | `email/2026-06-24/uuid.png` |
| User avatars | `avatars` | `avatars/2026-06-24/uuid.jpg` |
| App 2 | `app2` | `app2/2026-06-24/uuid.webp` |

---

## Testing

### Browser test UI

Open the Worker root URL in a browser:

- Production: `https://image-upload-server.grushfav.workers.dev`
- Local: `http://localhost:8787`

Paste your `UPLOAD_API_KEY`, select an image, and click **Run full upload test**.

### Command line (Windows CMD)

**Step 1 — get upload URL** (use exact file size in bytes):

```cmd
curl.exe -X POST "https://image-upload-server.grushfav.workers.dev/upload-url" -H "Content-Type: application/json" -H "Authorization: Bearer YOUR_API_KEY" -d "{\"contentType\":\"image/png\",\"contentLength\":2508097,\"prefix\":\"email\"}"
```

**Step 2 — upload file** (copy only the `uploadUrl` value, not the rest of the JSON):

```cmd
curl.exe -X PUT "PASTE_uploadUrl_HERE" -H "Content-Type: image/png" -H "Content-Length: 2508097" --data-binary "@C:\path\to\image.png"
```

### PowerShell (both steps)

```powershell
$file = "C:\path\to\image.png"
$size = (Get-Item $file).Length

$resp = Invoke-RestMethod -Uri "https://image-upload-server.grushfav.workers.dev/upload-url" -Method POST -Headers @{
  "Content-Type" = "application/json"
  "Authorization" = "Bearer YOUR_API_KEY"
} -Body (@{ contentType = "image/png"; contentLength = $size; prefix = "email" } | ConvertTo-Json)

curl.exe -X PUT $resp.uploadUrl `
  -H "Content-Type: $($resp.headers.'Content-Type')" `
  -H "Content-Length: $($resp.headers.'Content-Length')" `
  --data-binary "@$file"

Write-Host "Uploaded to:" $resp.publicUrl
```

---

## Security

| Control | Behavior |
|---------|----------|
| **API key** | `UPLOAD_API_KEY` is required. Requests without a valid `Authorization: Bearer …` header get `401`. If the secret is missing from the Worker, the endpoint returns `503`. |
| **Image types only** | Only `image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/avif`, `image/heic`, and `image/heif` are accepted. |
| **Signed file size** | `contentLength` is included in the presigned signature. B2 rejects uploads that don't match the declared size and type. |
| **Safe object keys** | Keys are `{prefix}/{YYYY-MM-DD}/{uuid}.{ext}` — UUIDs prevent collisions; path traversal (`..`) is stripped from prefixes. |
| **Max size cap** | Worker rejects requests above `MAX_UPLOAD_BYTES` before issuing a URL. |

### Integration security checklist

- Store `IMAGE_UPLOAD_API_KEY` in server environment variables only — never in frontend bundles.
- Use **Pattern B's proxy endpoint** if the browser uploads files; do not expose the Worker API key to clients.
- Restrict B2 application keys to the minimum bucket permissions needed.
- Set `ALLOWED_ORIGINS` to your app origins instead of `*` in production.
- Rotate the API key if it was ever exposed.

---

## Pricing

### Cloudflare Workers (this service)

| Plan | Cost | Limits |
|------|------|--------|
| **Free** | $0 | 100,000 requests/day, 10 ms CPU per request |
| **Paid** | $5/month | 10M requests/month, more CPU headroom |

This Worker only handles small JSON requests (presigned URL generation). Image bytes go directly to Backblaze, so each upload uses ~1 Worker request. The free tier supports roughly **50,000 uploads/day**.

### Backblaze B2 (storage)

| Item | Cost |
|------|------|
| Storage | ~$0.006/GB/month |
| Download | First 1 GB/day free, then ~$0.01/GB |

---

## Scripts

| Command / script | Description |
|------------------|-------------|
| `npm run dev` | Start local dev server |
| `npm run deploy` | Deploy to Cloudflare |
| `npm run check` | Validate Wrangler config |
| `npm run types` | Regenerate Worker types |
| `node scripts/setup-b2-cors.mjs` | Configure B2 CORS for browser uploads |
| `node scripts/set-b2-bucket-public.mjs` | Set bucket to public for viewable image URLs |

Example:

```bash
B2_KEY_ID=... B2_APPLICATION_KEY=... node scripts/setup-b2-cors.mjs
B2_KEY_ID=... B2_APPLICATION_KEY=... node scripts/set-b2-bucket-public.mjs
```
