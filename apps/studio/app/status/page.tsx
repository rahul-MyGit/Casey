import { probes } from "../status";
export const dynamic = "force-dynamic";
export default async function Home() {
    const rows = await probes();
    const count = rows.filter((row) => row.ready).length;
    return (
        <main>
            <header>
                <strong>
                    <span aria-hidden="true">↳</span> casey
                </strong>
                <a href="/">Back to Casey</a>
            </header>
            <section>
                <small>01 / SERVICE STATUS</small>
                <h1>{count === 3 ? "All systems ready." : "Waiting for services."}</h1>
                <p>{count} of 3 backend services connected to PostgreSQL and Redis.</p>
            </section>
            <ul>
                {rows.map(({ name, role, ready }) => (
                    <li key={name}>
                        <b>{name}</b>
                        <span>{role}</span>
                        <em data-up={ready}>{ready ? "Ready" : "Unavailable"}</em>
                    </li>
                ))}
            </ul>
            <footer>
                <small>Checked at {new Date().toISOString().slice(11, 19)} UTC</small>
                <form action="/status">
                    <button type="submit">Check again ↻</button>
                </form>
            </footer>
        </main>
    );
}
