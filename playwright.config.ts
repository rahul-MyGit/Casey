import { defineConfig } from "@playwright/test";
export default defineConfig({
    testDir: "e2e",
    outputDir: "test-results",
    use: { baseURL: "http://127.0.0.1:3010", channel: "chromium" },
    webServer: {
        command:
            "node apps/studio/node_modules/next/dist/bin/next start apps/studio -H 127.0.0.1 -p 3010",
        url: "http://127.0.0.1:3010",
        reuseExistingServer: false,
    },
});
