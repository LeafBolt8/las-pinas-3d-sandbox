import { defineConfig } from "vite";

const LOOPBACK_HOST = "127.0.0.1";
const PASS_PORT = 3007;

export default defineConfig({
  server: {
    host: LOOPBACK_HOST,
    port: PASS_PORT,
    strictPort: true,
  },
  preview: {
    host: LOOPBACK_HOST,
    port: PASS_PORT,
    strictPort: true,
  },
});
