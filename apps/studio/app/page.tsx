import { Workspace } from "./workspace";

export default async function Home({
    searchParams,
}: {
    searchParams: Promise<{ login?: string }>;
}) {
    const { login } = await searchParams;
    return (
        <main className="workspace">
            <header>
                <strong>
                    <span aria-hidden="true">↳</span> casey
                </strong>
                <a href="/status">Service status ↗</a>
            </header>
            <Workspace loginFailed={login === "failed"} />
        </main>
    );
}
