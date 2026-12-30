import { CustomError } from "@casey/runtime";
import { json, Router } from "express";
import { dashboardController } from "../controllers/dashboard.controller";
import { isProtected } from "../middleware/auth.middleware";
import type { AuthService } from "../service/auth.service";
export function dashboardRoutes(auth: AuthService) {
    const router = Router();
    const { overview, settings, rerun, key } = dashboardController(auth);
    router.use(
        isProtected(auth),
        (req, res, next) => {
            res.set("Cache-Control", "no-store");
            if (req.method !== "GET" && req.get("origin") !== auth.settings.origin)
                throw new CustomError(403, "Invalid origin");
            next();
        },
        json({ limit: "8kb" }),
    );
    router.get("/:id", overview);
    router.put("/:id/settings", settings);
    router.post("/:id/rerun/:number", rerun);
    router.put("/key", key);
    router.delete("/key", key);
    return router;
}
