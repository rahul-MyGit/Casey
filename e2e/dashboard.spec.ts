import { expect, test } from "@playwright/test";

for (const width of [390, 1280]) {
    test(`installation, review, quota, rerun and revoked access at ${width}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        const repo = { id: "1", fullName: "studio/fern", private: true };
        let installed = false,
            revoked = false,
            retries = 0;
        const data = {
            account: { platform: true, remaining: 0, key: null },
            admin: true,
            more: false,
            policy: { rules: {}, warning: null },
            settings: { sponsor: true, enabled: true, gifs: false, drafts: false, confidence: 0.8 },
            metrics: { total: 1, pulls: 1, score: 90 },
            usage: [
                { day: "2026-01-01", provider: "anthropic", tokens: 500, cost: 0.005, unknown: 0 },
            ],
            runs: [
                {
                    id: "a",
                    number: 17,
                    title: "Guard the average",
                    head: "ab12cde",
                    status: "published",
                    reason: null,
                    receivedAt: "2026-01-01",
                    analysis: {
                        score: 90,
                        summary: "Check input",
                        findings: [
                            {
                                path: "avg.ts",
                                line: 9,
                                severity: "high",
                                problem: "Zero count",
                                fix: "Guard empty input",
                                evidence: "Division",
                                consequence: "Invalid result",
                                fingerprint: "abc",
                            },
                        ],
                    },
                    coverage: { total: 1, reviewable: 1, skipped: [], warning: null },
                },
            ],
        };
        await page.route("**/api/v1/**", (route) => {
            const path = new URL(route.request().url()).pathname.slice(7);
            const ok = (data: unknown) => route.fulfill({ json: { data } });
            if (path === "/auth/session")
                return ok({
                    configured: true,
                    user: { login: "user" },
                    installUrl: "https://github.com/apps/fixture/installations/new",
                });
            if (path === "/repositories") return ok(installed ? [repo] : []);
            if (path === "/repositories/1") return ok(repo);
            if (path === "/dashboard/1/rerun/17") {
                retries++;
                return ok(true);
            }
            if (path === "/dashboard/1" && !revoked) return ok(data);
            return route.fulfill({ status: 403 });
        });
        await page.goto("/");
        await expect(page.getByText("No accessible repositories", { exact: false })).toBeVisible();
        await expect(page.getByText("Install Casey on GitHub", { exact: false })).toHaveAttribute(
            "href",
            /installations/,
        );
        installed = true;
        await page.getByText("Refresh access").click();
        await page.getByText("Select →").click();
        await expect(page.getByText(/Quota exhausted/)).toBeVisible();
        await page.getByText(/Zero count/).click();
        await expect(page.getByText(/Guard empty input/)).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            width,
        );
        await page.getByText("Rerun latest").click();
        await expect(page.getByText(/Review queued/)).toBeVisible();
        expect(retries).toBe(1);
        await page.keyboard.press("Control+k");
        await page.getByRole("dialog").getByText("Usage").click();
        await expect(page.getByText("500 tokens")).toBeVisible();
        await page.getByRole("navigation").getByText("Settings").click();
        await expect(page.getByLabel("Automatic reviews")).toBeChecked();
        revoked = true;
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await expect(page.getByRole("main").getByRole("alert")).toContainText("Access revoked");
        await expect(page.getByText("Personal key")).toHaveCount(0);
    });
}
