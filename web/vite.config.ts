import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    // locales/ sits beside web/ because the servers will read it too.
    fs: { allow: [".", "../locales"] },
  },
  test: { environment: "node" },
});
