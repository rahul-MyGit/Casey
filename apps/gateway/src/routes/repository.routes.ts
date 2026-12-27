import { Router } from "express";
import { repositoryController } from "../controllers/repository.controller";
import { isProtected } from "../middleware/auth.middleware";
import type { AuthService } from "../service/auth.service";

export function repositoryRoutes(auth: AuthService) {
    const router = Router();
    const { listRepositories, getRepository } = repositoryController(auth.installations);
    router.get("/", isProtected(auth), listRepositories);
    router.get("/:id", isProtected(auth), getRepository);
    return router;
}
