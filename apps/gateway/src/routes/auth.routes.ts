import { Router } from "express";
import { authController } from "../controllers/auth.controller";
import type { AuthService } from "../service/auth.service";

export function authRoutes(auth: AuthService) {
    const router = Router();
    const { login, callback, session, logout } = authController(auth);
    router.get("/login", login);
    router.get("/callback", callback);
    router.get("/session", session);
    router.post("/logout", logout);
    return router;
}
