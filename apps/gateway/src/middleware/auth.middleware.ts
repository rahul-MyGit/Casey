import type { Principal } from "@casey/github";
import { asyncHandler, CustomError } from "@casey/runtime";
import { parseCookie } from "cookie";
import type { Request } from "express";
import type { AuthService } from "../service/auth.service";

declare global {
    namespace Express {
        interface Request {
            principal?: Principal;
        }
    }
}

export function sessionId(req: Request) {
    return parseCookie(req.headers.cookie ?? "").casey_session;
}

export function isProtected(auth: AuthService) {
    return asyncHandler(async (req, _res, next) => {
        const actor = await auth.getPrincipal(sessionId(req));
        if (!actor) throw new CustomError(401, "Sign in to continue");
        req.principal = actor;
        next();
    });
}

export function principal(req: Request) {
    if (!req.principal) throw new CustomError(401, "Sign in to continue");
    return req.principal;
}
