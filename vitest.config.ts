import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // Small per-IP budget so tests can hit the limit quickly.
      miniflare: { bindings: { IP_CERTS_PER_MINUTE: "10" } },
    }),
  ],
});
