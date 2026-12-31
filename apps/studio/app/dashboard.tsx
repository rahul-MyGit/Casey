import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { ApiError, api } from "./api";
import { type DashboardData, dashboard, type Update } from "./dashboard-data";
import { History } from "./history";
import { Preferences, Usage } from "./preferences";

export function Dashboard({ id, name, back }: { id: string; name: string; back: () => void }) {
    const [data, setData] = useState<DashboardData>();
    const [tab, setTab] = useState("Reviews");
    const [page, setPage] = useState(1);
    const [days, setDays] = useState(30);
    const [filter, setFilter] = useState(() =>
        new URLSearchParams(window.location.search).get("run")
            ? `&run=${new URLSearchParams(window.location.search).get("run")}`
            : "",
    );
    const [refresh, reload] = useState(0);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState("");
    const dialog = useRef<HTMLDialogElement>(null);
    const [query, setQuery] = useState("");
    useEffect(() => {
        const handle = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "k") {
                e.preventDefault();
                dialog.current?.showModal();
            }
        };
        window.addEventListener("keydown", handle);
        return () => window.removeEventListener("keydown", handle);
    }, []);
    useEffect(() => {
        const controller = new AbortController();
        setError("");
        setData(undefined);
        api(`/dashboard/${id}?page=${page}&days=${days}${filter}&refresh=${refresh}`, dashboard, {
            signal: controller.signal,
        })
            .then((result) => {
                if (!controller.signal.aborted) setData(result);
            })
            .catch((err) => {
                if (!controller.signal.aborted)
                    setError(
                        err instanceof ApiError && err.status === 403
                            ? "Access revoked. Refresh your repositories."
                            : "Could not load reviews. Check your session and try again.",
                    );
            });
        return () => controller.abort();
    }, [id, page, days, filter, refresh]);
    function denyAccess() {
        setData(undefined);
        setError("Access denied. Refresh your repositories.");
    }
    const update: Update = async (path, method, body) => {
        setBusy(true);
        setNotice("");
        try {
            await api(`/dashboard${path}`, z.literal(true), {
                method,
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            setPage(1);
            setFilter("");
            setNotice("Review queued. Refresh for progress.");
            reload((n) => n + 1);
        } catch (err) {
            if (err instanceof ApiError && [401, 403].includes(err.status)) denyAccess();
            else setNotice("Could not queue review. Check permissions and PR status.");
        } finally {
            setBusy(false);
        }
    };
    const tabs = ["Reviews", "Usage", "Settings"];
    return (
        <div className="dashboard">
            <div className="tools">
                <button type="button" onClick={back}>
                    ← Repositories
                </button>
                <button type="button" onClick={() => dialog.current?.showModal()}>
                    Commands ⌘ K
                </button>
            </div>
            <dialog ref={dialog} aria-label="Commands">
                <input
                    aria-label="Find command"
                    placeholder="Find a command"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                />
                {[...tabs, "Repositories", "Refresh"]
                    .filter((x) => x.toLowerCase().includes(query.toLowerCase()))
                    .map((x) => (
                        <button
                            type="button"
                            key={x}
                            onClick={() => {
                                dialog.current?.close();
                                setQuery("");
                                if (x === "Repositories") back();
                                else if (x === "Refresh") reload((n) => n + 1);
                                else setTab(x);
                            }}
                        >
                            {x}
                        </button>
                    ))}
            </dialog>
            <h1>{name}</h1>
            <nav>
                {tabs.map((x) => (
                    <button
                        type="button"
                        key={x}
                        aria-pressed={tab === x}
                        onClick={() => {
                            setTab(x);
                            setNotice("");
                        }}
                    >
                        {x}
                    </button>
                ))}
                <button type="button" onClick={() => reload((n) => n + 1)}>
                    Refresh
                </button>
            </nav>
            {notice && <p role="status">{notice}</p>}
            {error ? (
                <p role="alert">{error}</p>
            ) : !data ? (
                <p role="status">Loading reviews…</p>
            ) : (
                <fieldset disabled={busy}>
                    <div className="metrics">
                        {[
                            ["Pull requests", data.metrics.pulls],
                            ["Review runs", data.metrics.total],
                            ["Avg. score", data.metrics.score ?? "—"],
                            ["Credits left", `${data.account.remaining}/5`],
                        ].map(([label, value]) => (
                            <div key={label}>
                                <small>{label}</small>
                                <b>{value}</b>
                            </div>
                        ))}
                    </div>
                    {!data.account.key && (!data.account.platform || !data.account.remaining) && (
                        <p className="warning">
                            {!data.account.remaining
                                ? "Quota exhausted."
                                : "Platform reviews unavailable."}{" "}
                            Add a personal key in Settings to sponsor reviews.
                        </p>
                    )}
                    {tab === "Settings" ? (
                        <Preferences
                            data={data}
                            id={id}
                            denyAccess={denyAccess}
                            onSaved={(patch) =>
                                setData((current) => (current ? { ...current, ...patch } : current))
                            }
                        />
                    ) : tab === "Usage" ? (
                        <Usage data={data} days={days} change={setDays} />
                    ) : (
                        <>
                            {filter && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setFilter("");
                                        setPage(1);
                                    }}
                                >
                                    All reviews
                                </button>
                            )}
                            <History
                                data={data}
                                update={update}
                                name={name}
                                id={id}
                                filter={(number) => {
                                    setFilter(`&number=${number}`);
                                    setPage(1);
                                }}
                            />
                            <div className="tools">
                                {page > 1 && (
                                    <button type="button" onClick={() => setPage(page - 1)}>
                                        Previous
                                    </button>
                                )}
                                {data.more && (
                                    <button type="button" onClick={() => setPage(page + 1)}>
                                        Next page
                                    </button>
                                )}
                            </div>
                        </>
                    )}
                </fieldset>
            )}
        </div>
    );
}
