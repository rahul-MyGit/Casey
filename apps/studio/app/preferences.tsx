import type { DashboardData, Update } from "./dashboard-data";
export function Preferences({
    data,
    update,
    id,
}: {
    data: DashboardData;
    update: Update;
    id: string;
}) {
    const { settings: s, account, admin, policy } = data;
    const key = account.key;
    return (
        <div className="panels">
            <div>
                <h2>Review settings</h2>
                <p>
                    {admin
                        ? "Enabling reviews sends diffs to your provider and makes you the sponsor for this repository, including contributions from forks."
                        : "Only repository administrators can change settings."}
                </p>
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        const form = new FormData(event.currentTarget);
                        void update(`/${id}/settings`, "PUT", {
                            enabled: form.has("enabled"),
                            drafts: form.has("drafts"),
                            gifs: form.has("gifs"),
                            confidence: Number(form.get("confidence")) / 100,
                        });
                    }}
                >
                    <fieldset disabled={!admin}>
                        <label>
                            <input type="checkbox" name="enabled" defaultChecked={s.enabled} />{" "}
                            Automatic reviews
                        </label>
                        <label>
                            <input type="checkbox" name="drafts" defaultChecked={s.drafts} />{" "}
                            Include drafts
                        </label>
                        <label>
                            <input type="checkbox" name="gifs" defaultChecked={s.gifs} /> Show
                            configured GIFs
                        </label>
                        <label>
                            Minimum confidence (%){" "}
                            <input
                                type="number"
                                min="0"
                                max="100"
                                required
                                name="confidence"
                                defaultValue={Math.round(s.confidence * 100)}
                            />
                        </label>
                        <button type="submit">Save settings</button>
                    </fieldset>
                </form>
                <details>
                    <summary>Default branch rules</summary>
                    {policy.warning}
                    <pre>{JSON.stringify(policy.rules, null, 2)}</pre>
                </details>
            </div>
            <div>
                <h2>Personal key</h2>
                <p>
                    {key ? `${key.provider} · ••••${key.suffix}` : "No key saved"} ·{" "}
                    {account.remaining} of 5 credits left
                </p>
                <p>
                    Your key applies to all reviews you sponsor. Removing it switches to available
                    platform credits.
                </p>
                <form
                    onSubmit={(event) => {
                        event.preventDefault();
                        const form = event.currentTarget;
                        void update("/key", "PUT", Object.fromEntries(new FormData(form)));
                        form.reset();
                    }}
                >
                    <label>
                        Provider{" "}
                        <select name="provider" defaultValue={key?.provider}>
                            <option value="anthropic">Anthropic</option>
                            <option value="openrouter">OpenRouter</option>
                        </select>
                    </label>
                    <label>
                        Model ID{" "}
                        <input
                            name="model"
                            required
                            defaultValue={key?.model}
                            placeholder="claude-haiku-4-5"
                        />
                    </label>
                    <label>
                        API key{" "}
                        <input
                            name="key"
                            type="password"
                            required
                            minLength={16}
                            autoComplete="off"
                        />
                    </label>
                    <button type="submit">{key ? "Rotate key" : "Validate and save"}</button>
                    {key && (
                        <button type="button" onClick={() => void update("/key", "DELETE")}>
                            Remove key
                        </button>
                    )}
                </form>
            </div>
        </div>
    );
}
export function Usage({
    data,
    days,
    change,
}: {
    data: DashboardData;
    days: number;
    change: (n: number) => void;
}) {
    const max = Math.max(1, ...data.usage.map((row) => row.tokens)),
        cost = Math.max(0.001, ...data.usage.map((row) => row.cost ?? 0));
    return (
        <>
            <div className="tools">
                <h2>Your usage</h2>
                <select
                    aria-label="Time range"
                    value={days}
                    onChange={(e) => change(Number(e.target.value))}
                >
                    {[7, 30, 90].map((n) => (
                        <option key={n} value={n}>
                            Last {n} days
                        </option>
                    ))}
                </select>
            </div>
            {!data.usage.length ? (
                <p>No calls on your account for this period.</p>
            ) : (
                <>
                    <p>
                        Daily tokens and estimated USD by provider. A dash means pricing was
                        unavailable.
                    </p>
                    {data.usage.map((row) => (
                        <div className="usage" key={row.day + row.provider}>
                            <small>
                                {row.day} · {row.provider}
                            </small>
                            <div>
                                {row.tokens.toLocaleString()} tokens
                                <meter aria-label="Tokens" value={row.tokens} max={max} />
                            </div>
                            <div>
                                {row.cost === null
                                    ? "—"
                                    : `$${row.cost.toFixed(5)}${row.unknown ? " (partial)" : ""}`}
                                <meter
                                    aria-label="Estimated cost"
                                    value={row.cost ?? 0}
                                    max={cost}
                                />
                            </div>
                        </div>
                    ))}
                </>
            )}
        </>
    );
}
