import { ApiResponse, CustomError } from "@casey/runtime";
import { Router } from "express";
import type { AuthService } from "../service/auth.service";
import { authRoutes } from "./auth.routes";
import { dashboardRoutes } from "./dashboard.routes";
import { repositoryRoutes } from "./repository.routes";

export function routes(auth?: AuthService) {
    const router = Router();
    if (!auth) {
        router.get("/auth/session", (_req, res) =>
            res.json(
                new ApiResponse(200, "Setup required", {
                    configured: false,
                    user: null,
                    installUrl: null,
                }),
            ),
        );
        router.use(() => {
            throw new CustomError(503, "Configure the GitHub App first");
        });
        return router;
    }
    router.use("/auth", authRoutes(auth));
    router.use("/repositories", repositoryRoutes(auth));
    router.use("/dashboard", dashboardRoutes(auth));
    return router;
}
