import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { InstallationService, type Provider } from "@casey/github";
import { CustomError, type Resources } from "@casey/runtime";
import { z } from "zod";

export type Settings = { origin: string; slug: string; clientId: string };
const random = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");
const principal = z.object({
    user: z.object({ id: z.string(), login: z.string() }),
    token: z.string(),
});
export const opaque = z.string().regex(/^[\w-]{43}$/);

export class AuthService {
    readonly installations;
    readonly storage;
    private redis;
    constructor(
        resources: Pick<Resources, "storage" | "redis">,
        private provider: Provider,
        readonly settings: Settings,
    ) {
        this.redis = resources.redis;
        this.storage = resources.storage;
        this.installations = new InstallationService(resources.storage, provider);
    }

    async beginLogin() {
        const browser = random();
        const state = random();
        const verifier = random();
        await this.redis.set(`casey:oauth:${hash(browser + state)}`, verifier, "EX", 600);
        const url = new URL("https://github.com/login/oauth/authorize");
        url.search = new URLSearchParams({
            client_id: this.settings.clientId,
            redirect_uri: `${this.settings.origin}/api/v1/auth/callback`,
            state,
            code_challenge: hash(verifier),
            code_challenge_method: "S256",
        }).toString();
        return { browser, url: url.href };
    }

    async completeLogin(browser: string, state: string, code: string) {
        const verifier = await this.redis.getdel(`casey:oauth:${hash(browser + state)}`);
        if (!verifier) throw new CustomError(400, "Login expired");
        const { user, token, ttl } = await this.provider.exchange(code, verifier);
        const session = random();
        // The browser holds a random key. Redis alone cannot reveal a GitHub token.
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", Buffer.from(session, "base64url"), iv);
        const body = Buffer.concat([
            cipher.update(JSON.stringify({ user, token })),
            cipher.final(),
        ]);
        const sealed = Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
        await this.redis.set(`casey:session:${hash(session)}`, sealed, "EX", ttl);
        return { session, ttl };
    }

    async getPrincipal(session: string | undefined) {
        if (!session || !opaque.safeParse(session).success) return null;
        const entry = await this.redis.get(`casey:session:${hash(session)}`);
        if (!entry) return null;
        const bytes = Buffer.from(entry, "base64url");
        const decipher = createDecipheriv(
            "aes-256-gcm",
            Buffer.from(session, "base64url"),
            bytes.subarray(0, 12),
        );
        decipher.setAuthTag(bytes.subarray(12, 28));
        const plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
        return principal.parse(JSON.parse(plain.toString()));
    }

    async logout(session: string | undefined) {
        if (session) await this.redis.del(`casey:session:${hash(session)}`);
    }
}
