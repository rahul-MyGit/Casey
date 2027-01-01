import { useState } from "react";
import type { DashboardData, Update } from "./dashboard-data";
export function History({
    data,
    id,
    name,
    update,
    filter,
}: {
    data: DashboardData;
    id: string;
    name: string;
    update: Update;
    filter: (number: number) => void;
}) {
    const [level, setLevel] = useState("all");
    const url = `https://github.com/${name}`;
    return (
        <>
            <div className="tools">
                <h2>Review history</h2>
                <select
                    aria-label="Severity"
                    value={level}
                    onChange={(e) => setLevel(e.target.value)}
                >
                    {["all", "high", "medium", "low"].map((l) => (
                        <option key={l} value={l}>
                            {l === "all" ? "All severities" : l}
                        </option>
                    ))}
                </select>
            </div>
            {!data.runs.length && (
                <p>No reviews yet. Enable automatic reviews in Settings and open a pull request.</p>
            )}
            {data.runs.map(
                ({
                    id: run,
                    title,
                    number,
                    receivedAt,
                    head,
                    status,
                    reason,
                    analysis,
                    coverage,
                }) => {
                    const issues =
                        analysis?.findings.filter((x) => level === "all" || level === x.severity) ??
                        [];
                    return (
                        <article key={run}>
                            <div className="run">
                                <div>
                                    <small>
                                        <a href={`${url}/pull/${number}`}>#{number}</a> ·{" "}
                                        <a href={`${url}/commit/${head}`}>{head.slice(0, 7)}</a> ·{" "}
                                        {new Date(receivedAt).toLocaleString()}
                                    </small>
                                    <h3>{title || `Pull request #${number}`}</h3>
                                </div>
                                <em data-up={status === "published"}>{status}</em>
                                <b>
                                    {analysis?.partial
                                        ? "Score withheld"
                                        : analysis?.score != null
                                          ? `${analysis.score}/100`
                                          : "—"}
                                </b>
                            </div>
                            {reason && status !== "published" && (
                                <small>{reason.replaceAll("_", " ")}</small>
                            )}
                            <p>{analysis?.summary}</p>
                            {Boolean(analysis?.diagnostics?.length) && (
                                <details>
                                    <summary>Review diagnostics</summary>
                                    <p>
                                        {analysis?.diagnostics
                                            ?.map((entry) => entry.replaceAll("_", " "))
                                            .join(" · ")}
                                    </p>
                                </details>
                            )}
                            {analysis?.rejected &&
                                Object.values(analysis.rejected).some(Boolean) && (
                                    <p>
                                        Filtered out · {analysis.rejected.invalidAnchor} off-diff ·{" "}
                                        {analysis.rejected.lowConfidence} below confidence threshold
                                        · {analysis.rejected.duplicate} duplicates ·{" "}
                                        {analysis.rejected.unverified ?? 0} unconfirmed
                                    </p>
                                )}
                            {issues.map((x) => (
                                <details key={x.fingerprint + x.line}>
                                    <summary>
                                        <small>
                                            {x.severity.toUpperCase()} · {x.path} L{x.line}
                                        </small>{" "}
                                        {x.problem}
                                    </summary>
                                    <p>
                                        {x.evidence} {x.consequence}
                                    </p>
                                    <p>
                                        <b>Suggested fix</b> {x.fix}
                                    </p>
                                </details>
                            ))}
                            {analysis && !issues.length && (
                                <p>
                                    {analysis.findings.length
                                        ? "No findings at this severity."
                                        : "No findings reported."}
                                </p>
                            )}
                            {coverage && (
                                <details>
                                    <summary>
                                        Coverage · {coverage.reviewable}/{coverage.total} files
                                    </summary>
                                    {coverage.warning}
                                    {coverage.skipped
                                        .map((x) => `${x.path} · ${x.reason}`)
                                        .join(", ") || " No files skipped."}
                                </details>
                            )}
                            <div className="tools">
                                <button type="button" onClick={() => filter(number)}>
                                    History for #{number}
                                </button>
                                {data.admin && data.settings.enabled && data.settings.sponsor && (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void update(`/${id}/rerun/${number}`, "POST")
                                        }
                                    >
                                        Rerun latest
                                    </button>
                                )}
                            </div>
                        </article>
                    );
                },
            )}
        </>
    );
}
