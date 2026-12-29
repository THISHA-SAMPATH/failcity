import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    // locales/ sits beside web/ because the servers will read it too.
    fs: { allow: [".", "../locales"] },
  },
  // No test waits for real time, so a slow one only means a busy computer.
  test: { environment: "node", testTimeout: 20_000 },
});
