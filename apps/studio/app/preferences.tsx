import { type FormEvent, useState } from "react";
import { z } from "zod";
import { ApiError, api } from "./api";
import type { DashboardData } from "./dashboard-data";

type PreferencesProps = {
    data: DashboardData;
    id: string;
    denyAccess: () => void;
    onSaved: (patch: Pick<DashboardData, "settings"> | Pick<DashboardData, "account">) => void;
};
type SaveState = "idle" | "saving" | "saved" | "error";

export function Preferences({ data, id, denyAccess, onSaved }: PreferencesProps) {
    const { settings: s, account, admin, policy } = data;
    const key = account.key;
    const [settingsState, setSettingsState] = useState<SaveState>("idle");
    const [keyState, setKeyState] = useState<SaveState>("idle");
    const [editing, setEditing] = useState(false);
    const [confirmRemoval, setConfirmRemoval] = useState(false);

    async function saveSettings(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const settings = {
            enabled: form.has("enabled"),
            drafts: form.has("drafts"),
            gifs: form.has("gifs"),
            confidence: Number(form.get("confidence")) / 100,
        };
        setSettingsState("saving");
        try {
            await api(`/dashboard/${id}/settings`, z.literal(true), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(settings),
            });
            onSaved({ settings: { ...settings, sponsor: true } });
            setSettingsState("saved");
        } catch (error) {
            if (error instanceof ApiError && [401, 403].includes(error.status)) return denyAccess();
            setSettingsState("error");
        }
    }

    async function changeKey(form?: FormData) {
        const input = form
            ? {
                  provider: String(form.get("provider")),
                  complexModel: String(form.get("complexModel") ?? "").trim() || undefined,
                  model: String(form.get("model")).trim(),
                  key: String(form.get("key")).trim(),
              }
            : null;
        setKeyState("saving");
        try {
            await api(
                "/dashboard/key",
                z.literal(true),
                input
                    ? {
                          method: "PUT",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify(input),
                      }
                    : { method: "DELETE" },
            );
            const saved = input
                ? {
                      provider: input.provider,
                      model: input.model,
                      complexModel: input.complexModel,
                      suffix: input.key.slice(-4),
                  }
                : null;
            onSaved({ account: { ...account, key: saved } });
            setEditing(false);
            setConfirmRemoval(false);
            setKeyState("saved");
        } catch (error) {
            if (error instanceof ApiError && [401, 403].includes(error.status)) return denyAccess();
            setKeyState("error");
        }
    }
    function submitKey(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        void changeKey(new FormData(event.currentTarget));
    }
    function cancel() {
        setKeyState("idle");
        setEditing(false);
        setConfirmRemoval(false);
    }
    return (
        <div className="panels">
            <div>
                <h2>Review settings</h2>
                <p>
                    {admin
                        ? "Enabling reviews sends diffs and nearby source code to your provider and makes you the sponsor for this repository, including contributions from forks."
                        : "Only repository administrators can change settings."}
                </p>
                <form onSubmit={saveSettings} onChange={() => setSettingsState("idle")}>
                    <fieldset disabled={!admin || settingsState === "saving"}>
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
                        <button type="submit">
                            {settingsState === "saving" ? "Saving…" : "Save settings"}
                        </button>
                        {settingsState === "saved" && (
                            <span role="status">Review settings saved.</span>
                        )}
                        {settingsState === "error" && (
                            <p role="alert">Could not save settings. Please try again.</p>
                        )}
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
                {key ? (
                    <>
                        <div className="saved-key" role="status">
                            <b>1 API key saved</b>
                            <span>
                                {key.provider === "anthropic" ? "Anthropic" : "OpenRouter"} · ••••
                                {key.suffix}
                            </span>
                            <code>{key.model}</code>
                            {key.complexModel && (
                                <span>
                                    Complex reviews · <code>{key.complexModel}</code>
                                </span>
                            )}
                        </div>
                        <p>
                            This key covers all reviews you sponsor. You only need to enter it again
                            to replace it.
                        </p>
                    </>
                ) : (
                    <>
                        {keyState === "saved" && <p role="status">API key removed.</p>}
                        <p>Add one API key for all reviews you sponsor.</p>
                    </>
                )}
                <fieldset disabled={keyState === "saving"}>
                    {key && !editing ? (
                        confirmRemoval ? (
                            <>
                                <p>
                                    {account.platform && account.remaining
                                        ? "Reviews will use your remaining platform credits."
                                        : "Reviews you sponsor will stop until you add a key."}
                                </p>
                                <button type="button" onClick={() => void changeKey()}>
                                    {keyState === "saving" ? "Removing…" : "Confirm removal"}
                                </button>
                                <button className="secondary" type="button" onClick={cancel}>
                                    Cancel
                                </button>
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setEditing(true);
                                        setKeyState("idle");
                                    }}
                                >
                                    Replace key
                                </button>
                                <button
                                    className="secondary"
                                    type="button"
                                    onClick={() => setConfirmRemoval(true)}
                                >
                                    Remove key
                                </button>
                            </>
                        )
                    ) : (
                        <form onSubmit={submitKey} onChange={() => setKeyState("idle")}>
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
                                Complex model ID (optional)
                                <input name="complexModel" defaultValue={key?.complexModel ?? ""} />
                                <small>
                                    Used for review and verification across 5+ eligible files or
                                    multiple batches. A stronger model may cost more.
                                </small>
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
                            <button type="submit">
                                {keyState === "saving"
                                    ? "Validating…"
                                    : key
                                      ? "Validate and replace"
                                      : "Validate and save"}
                            </button>
                            {key && (
                                <button className="secondary" type="button" onClick={cancel}>
                                    Cancel
                                </button>
                            )}
                        </form>
                    )}
                    {keyState === "error" && (
                        <p role="alert">
                            {confirmRemoval
                                ? "Could not remove the key. Please try again."
                                : "Could not save the key. Check the provider, model and API key."}
                        </p>
                    )}
                </fieldset>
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
