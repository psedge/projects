declare namespace Cloudflare {
  interface Env {
    BUCKET: R2Bucket;
    ASSETS: Fetcher;
    ALLOWED_IPS: string;
  }
}
