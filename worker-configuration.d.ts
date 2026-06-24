interface Env {
  B2_KEY_ID: string;
  B2_APPLICATION_KEY: string;
  B2_REGION: string;
  B2_BUCKET: string;
  MAX_UPLOAD_BYTES: string;
  UPLOAD_URL_TTL_SECONDS: string;
  ALLOWED_ORIGINS: string;
  UPLOAD_API_KEY: string;
  ASSETS: Fetcher;
}
