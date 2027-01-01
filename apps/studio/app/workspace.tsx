"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { ApiError, api } from "./api";
import { Dashboard } from "./dashboard";
import { SignIn } from "./sign-in";

const session = z.object({
    configured: z.boolean(),
    user: z.object({ login: z.string() }).nullable(),
    installUrl: z.url().nullable(),
});
const repository = z.object({ id: z.string(), fullName: z.string(), private: z.boolean() });
type Repo = z.infer<typeof repository>;

function errorMessage(error: unknown) {
    if (error instanceof ApiError && error.status === 403)
        return "Access denied. Ask the installation owner for repository access, then refresh.";
    if (error instanceof ApiError && error.status === 401)
        return "Your session expired. Sign in again.";
    return "Could not reach Casey or GitHub. Check the service status and try again.";
}

export function Workspace({ loginFailed }: { loginFailed: boolean }) {
    const [account, setAccount] = useState<z.infer<typeof session>>();
    const [repos, setRepos] = useState<Repo[]>([]);
    const [selectedId, setSelectedId] = useState("");
    const [error, setError] = useState("");
    const [pending, setPending] = useState(true);
    const [query, setQuery] = useState("");
    const selected = repos.find((repo) => repo.id === selectedId);

    const refresh = useCallback(async (signal?: AbortSignal) => {
        setPending(true);
        setRepos([]);
        setSelectedId("");
        setError("");
        try {
            const current = await api("/auth/session", session, { signal });
            if (signal?.aborted) return;
            setAccount(current);
            if (current.user) {
                const list = await api("/repositories", repository.array(), { signal });
                if (signal?.aborted) return;
                setRepos(list);
                setSelectedId(new URLSearchParams(window.location.search).get("repo") ?? "");
            }
        } catch (error) {
            if (!signal?.aborted) setError(errorMessage(error));
        } finally {
            if (!signal?.aborted) setPending(false);
        }
    }, []);

    useEffect(() => {
        const controller = new AbortController();
        void refresh(controller.signal);
        return () => controller.abort();
    }, [refresh]);

    async function selectRepository(id: string) {
        setPending(true);
        setSelectedId("");
        setError("");
        try {
            const current = await api(`/repositories/${id}`, repository);
            setSelectedId(current.id);
        } catch (error) {
            setRepos([]);
            setError(errorMessage(error));
        } finally {
            setPending(false);
        }
    }

    async function signOut() {
        setPending(true);
        try {
            await api("/auth/logout", z.null(), { method: "POST" });
            window.location.replace("/");
        } catch (error) {
            setError(errorMessage(error));
            setPending(false);
        }
    }

    return (
        <>
            <header>
                <strong>
                    <span aria-hidden="true">↳</span> casey
                </strong>
                <a href="/status">Service status ↗</a>
                {account?.user && (
                    <div className="account">
                        <small>@{account.user.login}</small>
                        <button type="button" disabled={pending} onClick={signOut}>
                            Sign out
                        </button>
                    </div>
                )}
            </header>
            {!account ? (
                <section>
                    {error ? (
                        <>
                            <p role="alert">{error}</p>
                            <button type="button" onClick={() => refresh()} disabled={pending}>
                                Retry
                            </button>
                        </>
                    ) : (
                        <p role="status">Checking your session…</p>
                    )}
                </section>
            ) : !account.user ? (
                <SignIn configured={account.configured} failed={loginFailed} />
            ) : (
                <section aria-busy={pending}>
                    {!selected && <h1>Repositories</h1>}
                    {pending && <p role="status">Checking access…</p>}
                    {error && (
                        <p role="alert">
                            {error} <a href="/api/v1/auth/login">Sign in again</a>
                        </p>
                    )}
                    {selected ? (
                        <Dashboard
                            key={selected.id}
                            id={selected.id}
                            name={selected.fullName}
                            back={() => {
                                window.history.replaceState(null, "", "/");
                                void refresh();
                            }}
                        />
                    ) : (
                        <>
                            {!pending && !error && !repos.length && (
                                <p>
                                    No accessible repositories yet. Install Casey or ask your
                                    organization owner to grant access.
                                </p>
                            )}
                            <input
                                aria-label="Search repositories"
                                placeholder="Search repositories…"
                                type="search"
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                            />
                            <ul>
                                {repos
                                    .filter((repo) =>
                                        repo.fullName.toLowerCase().includes(query.toLowerCase()),
                                    )
                                    .map((repo) => (
                                        <li key={repo.id}>
                                            <span>
                                                {repo.fullName} ·{" "}
                                                {repo.private ? "Private" : "Public"}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={pending}
                                                onClick={() => selectRepository(repo.id)}
                                            >
                                                Select →
                                            </button>
                                        </li>
                                    ))}
                            </ul>
                            <div className="tools">
                                {account.installUrl && (
                                    <a href={account.installUrl}>Install Casey on GitHub ↗</a>
                                )}
                                <button type="button" disabled={pending} onClick={() => refresh()}>
                                    Refresh access
                                </button>
                            </div>
                        </>
                    )}
                </section>
            )}
        </>
    );
}
