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
        await page.keyboard.press("Meta+k");
        const palette = page.getByRole("dialog");
        const search = palette.getByRole("combobox");
        await expect(search).toBeFocused();
        await expect(palette.getByRole("option")).toHaveCount(5);
        await expect(palette.getByRole("button", { name: "Close commands" })).toBeInViewport({
            ratio: 1,
        });
        expect(await palette.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await search.fill("unknown");
        await expect(palette.getByRole("status")).toContainText("No commands");
        await search.fill("set");
        await expect(palette.getByRole("option")).toHaveCount(1);
        await search.press("Enter");
        await expect(page.getByLabel("Automatic reviews")).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            width,
        );
        await page.keyboard.press("Control+k");
        await expect(search).toHaveValue("");
        await search.press("ArrowUp");
        await expect(palette.getByRole("option", { selected: true })).toContainText("Refresh");
        await search.press("ArrowDown");
        await expect(palette.getByRole("option", { selected: true })).toContainText("Reviews");
        await search.press("Escape");
        await expect(palette).not.toBeVisible();
        await page.getByRole("button", { name: /Commands/ }).click();
        await page.getByRole("dialog").getByText("Usage").click();
        await expect(page.getByText("500 tokens")).toBeVisible();
        await page.getByRole("navigation").getByText("Settings").click();
        await expect(page.getByLabel("Automatic reviews")).toBeChecked();
        const drafts = page.getByLabel("Include drafts");
        const input = page.getByLabel("API key", { exact: true });
        const saveKey = page.getByRole("button", { name: "Validate and save" });
        const saveSettings = page.getByRole("button", { name: "Save settings" });
        const draftKey = "fixture-only-key-4321";
        let release = () => {};
        const pending = new Promise<void>((resolve) => {
            release = resolve;
        });
        await page.route("**/dashboard/1/settings", async (route) => {
            await pending;
            await route.fulfill({ json: { data: true } });
        });
        let failKey = true;
        await page.route("**/dashboard/key", (route) =>
            failKey ? route.fulfill({ status: 422 }) : route.fulfill({ json: { data: true } }),
        );
        await page.getByLabel("Complex model ID").fill("fixture-strong");
        await page.getByLabel("Model ID", { exact: true }).fill("claude-haiku-4-5");
        await input.fill(draftKey);
        await saveSettings.click();
        await expect(page.getByRole("button", { name: "Saving…" })).toBeDisabled();
        await expect(saveKey).toBeEnabled();
        await expect(input).toBeEditable();
        release();
        await expect(page.getByText("Review settings saved.")).toBeVisible();
        await expect(input).toHaveValue(draftKey);
        await drafts.check();
        await saveKey.click();
        await expect(page.getByText(/Could not save the key/)).toBeVisible();
        await expect(input).toHaveValue(draftKey);
        failKey = false;
        await saveKey.click();
        await expect(page.getByText("1 API key saved")).toBeVisible();
        await expect(page.getByText("Anthropic · ••••4321")).toBeVisible();
        await expect(page.getByText("fixture-strong")).toBeVisible();
        await expect(page.getByText("claude-haiku-4-5")).toBeVisible();
        await expect(input).toHaveCount(0);
        await expect(drafts).toBeChecked();
        await page.getByRole("button", { name: "Replace key" }).click();
        await expect(input).toHaveValue("");
        await input.fill("fixture-replacement-5678");
        await page.getByRole("button", { name: "Cancel" }).click();
        await expect(input).toHaveCount(0);
        await page.getByRole("button", { name: "Remove key" }).click();
        await page.getByRole("button", { name: "Confirm removal" }).click();
        await expect(input).toHaveValue("");
        await expect(drafts).toBeChecked();
        revoked = true;
        await page.getByRole("button", { name: "Refresh", exact: true }).click();
        await expect(page.getByRole("main").getByRole("alert")).toContainText("Access revoked");
        await expect(page.getByText("Personal key")).toHaveCount(0);
    });
}
