import { Workspace } from "./workspace";

export default async function Home({
    searchParams,
}: {
    searchParams: Promise<{ login?: string }>;
}) {
    const { login } = await searchParams;
    return (
        <main className="workspace">
            <Workspace loginFailed={login === "failed"} />
        </main>
    );
}
