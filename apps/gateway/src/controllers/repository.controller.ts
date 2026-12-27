import type { InstallationService } from "@casey/github";
import { ApiResponse, asyncHandler } from "@casey/runtime";
import { z } from "zod";
import { principal } from "../middleware/auth.middleware";

export function repositoryController(service: InstallationService) {
    const listRepositories = asyncHandler(async (req, res) => {
        const rows = await service.listRepositories(principal(req));
        res.json(new ApiResponse(200, "Repositories", rows));
    });

    const getRepository = asyncHandler(async (req, res) => {
        const id = z
            .string()
            .regex(/^[1-9]\d{0,19}$/)
            .parse(req.params.id);
        const repo = await service.authorizeRepository(principal(req), id);
        res.json(new ApiResponse(200, "Repository", repo));
    });
    return { listRepositories, getRepository };
}
