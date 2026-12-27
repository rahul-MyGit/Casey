export function SignIn({ configured, failed }: { configured: boolean; failed: boolean }) {
    return (
        <section className="intro">
            <div>
                <small>GITHUB PULL REQUESTS</small>
                <h1>
                    Choose where
                    <br />
                    Casey <i>reviews.</i>
                </h1>
                <p>
                    Connect GitHub to choose the repositories Casey can access. You can change
                    access in GitHub at any time.
                </p>
                {failed && <p role="alert">Sign-in expired or was cancelled. Please try again.</p>}
                {configured ? (
                    <a className="action" href="/api/v1/auth/login">
                        Continue with GitHub <span>→</span>
                    </a>
                ) : (
                    <details>
                        <summary>
                            Set up GitHub <span aria-hidden="true">+</span>
                        </summary>
                        <ol>
                            <li>
                                <a
                                    href="https://github.com/settings/apps/new"
                                    target="_blank"
                                    rel="noreferrer"
                                >
                                    Register a GitHub App ↗
                                </a>{" "}
                                using the callback and webhook instructions in the README.
                            </li>
                            <li>
                                Fill in the GitHub settings in the local <code>.env</code> file.
                            </li>
                            <li>Restart the development server and refresh this page.</li>
                        </ol>
                    </details>
                )}
            </div>
            <div className="branch-art" aria-hidden="true">
                <svg aria-hidden="true" viewBox="0 0 360 360" fill="none">
                    <path
                        d="M105 -10V375M105 70C105 154 251 83 251 175V212C251 292 105 221 105 306"
                        stroke="#c5ef71"
                        strokeWidth="6"
                    />
                    {[70, 180, 306].map((y) => (
                        <circle
                            key={y}
                            cx="105"
                            cy={y}
                            r="13"
                            fill="#18362f"
                            stroke="#e5f3dd"
                            strokeWidth="6"
                        />
                    ))}
                    <g transform="translate(251 185) rotate(-9)">
                        <rect x="-64" y="-64" width="128" height="128" rx="34" fill="#c5ef71" />
                        <path
                            d="M-28 0L-9 20L30 -21"
                            stroke="#16342e"
                            strokeWidth="14"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                    </g>
                </svg>
            </div>
        </section>
    );
}
