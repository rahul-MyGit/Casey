import { ApiResponse, asyncHandler, CustomError } from "@casey/runtime";
import { parseCookie } from "cookie";
import { z } from "zod";
import { sessionId } from "../middleware/auth.middleware";
import { type AuthService, opaque } from "../service/auth.service";

export function authController(auth: AuthService) {
    const { origin, slug } = auth.settings;
    const cookie = {
        httpOnly: true,
        secure: origin.startsWith("https://"),
        sameSite: "lax",
        path: "/",
    } as const;

    const login = asyncHandler(async (_req, res) => {
        const { browser, url } = await auth.beginLogin();
        res.cookie("casey_login", browser, { ...cookie, maxAge: 600000 });
        res.redirect(url);
    });

    const callback = asyncHandler(async (req, res) => {
        res.clearCookie("casey_login", cookie);
        try {
            const { state, code } = z
                .object({ state: opaque, code: z.string().min(1).max(512) })
                .parse(req.query);
            const browser = opaque.parse(parseCookie(req.headers.cookie ?? "").casey_login);
            const result = await auth.completeLogin(browser, state, code);
            await auth.logout(sessionId(req));
            res.cookie("casey_session", result.session, { ...cookie, maxAge: result.ttl * 1000 });
            res.redirect(`${origin}/`);
        } catch {
            res.redirect(`${origin}/?login=failed`);
        }
    });

    const session = asyncHandler(async (req, res) => {
        const actor = await auth.getPrincipal(sessionId(req));
        res.json(
            new ApiResponse(200, "Session", {
                configured: true,
                user: actor?.user ?? null,
                installUrl: `https://github.com/apps/${slug}/installations/new`,
            }),
        );
    });

    const logout = asyncHandler(async (req, res) => {
        if (req.get("origin") !== origin) throw new CustomError(403, "Invalid origin");
        await auth.logout(sessionId(req));
        res.clearCookie("casey_session", cookie);
        res.json(new ApiResponse(200, "Signed out", null));
    });

    return { login, callback, session, logout };
}
