import { type KeyboardEvent, useEffect, useRef, useState } from "react";

const paths = {
    Search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6",
    Reviews: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5",
    Usage: "M5 20V11M12 20V4M19 20v-6",
    Settings:
        "M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z",
    Repositories: "M3 7a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z",
    Refresh: "M20 5v6h-6M20 11a8 8 0 1 0-2 7",
};
function Icon({ name }: { name: keyof typeof paths }) {
    return (
        <svg
            width="19"
            height="19"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d={paths[name]} />
        </svg>
    );
}

export const tabs = ["Reviews", "Usage", "Settings"] as const;
const commands = [...tabs, "Repositories", "Refresh"] as const;
type Command = (typeof commands)[number];
type Props = { current: string; onSelect: (command: Command) => void };

export function CommandPalette({ current, onSelect }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [query, setQuery] = useState("");
    const [active, setActive] = useState(0);
    const matches = commands.filter((name) =>
        name.toLowerCase().includes(query.trim().toLowerCase()),
    );
    const selected = matches[active];

    useEffect(() => {
        function toggle(event: globalThis.KeyboardEvent) {
            if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
            event.preventDefault();
            if (event.repeat) return;
            if (dialog.current?.open) dialog.current.close();
            else dialog.current?.showModal();
        }
        window.addEventListener("keydown", toggle);
        return () => window.removeEventListener("keydown", toggle);
    }, []);

    function choose(command: Command) {
        dialog.current?.close();
        onSelect(command);
    }
    function handleKey(event: KeyboardEvent<HTMLInputElement>) {
        if (event.nativeEvent.isComposing || !selected) return;
        if (event.key === "Enter") {
            event.preventDefault();
            choose(selected);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            const index = (active + step + matches.length) % matches.length;
            setActive(index);
            dialog.current
                ?.querySelectorAll('[role="option"]')
                [index]?.scrollIntoView({ block: "nearest" });
        }
    }

    return (
        <>
            <button
                className="palette-trigger"
                type="button"
                aria-haspopup="dialog"
                onClick={() => dialog.current?.showModal()}
            >
                <Icon name="Search" /> Commands <kbd>⌘ K</kbd>
            </button>
            <dialog
                className="palette"
                ref={dialog}
                aria-label="Commands"
                onClose={() => {
                    setQuery("");
                    setActive(0);
                }}
                onPointerDown={(event) => {
                    if (event.target === dialog.current) dialog.current.close();
                }}
            >
                <div className="palette-search">
                    <Icon name="Search" />
                    <input
                        role="combobox"
                        aria-label="Find command"
                        aria-controls="commands"
                        aria-expanded="true"
                        aria-activedescendant={selected ? `command-${selected}` : undefined}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder="Search commands…"
                        value={query}
                        onKeyDown={handleKey}
                        onChange={(event) => {
                            setQuery(event.target.value);
                            setActive(0);
                        }}
                    />
                    <button
                        type="button"
                        aria-label="Close commands"
                        onClick={() => dialog.current?.close()}
                    >
                        Esc
                    </button>
                </div>
                <div
                    className="palette-list"
                    id="commands"
                    role="listbox"
                    aria-label="Available commands"
                >
                    {matches.map((name, index) => (
                        <button
                            type="button"
                            tabIndex={-1}
                            key={name}
                            role="option"
                            id={`command-${name}`}
                            aria-selected={index === active}
                            onPointerMove={() => setActive(index)}
                            onClick={() => choose(name)}
                        >
                            <Icon name={name} />
                            <span>{name}</span>
                            {name === current && <small>Current</small>}
                            {index === active && <kbd>↵</kbd>}
                        </button>
                    ))}
                </div>
                {!matches.length && (
                    <p role="status">No commands found. Try “Settings” or “Usage”.</p>
                )}
                <div className="palette-help">
                    <kbd>↑</kbd>
                    <kbd>↓</kbd> Navigate <kbd>↵</kbd> Select
                </div>
            </dialog>
        </>
    );
}
