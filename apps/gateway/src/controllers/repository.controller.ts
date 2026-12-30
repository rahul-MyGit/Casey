import type { InstallationService } from "@casey/github";
import { ApiResponse, asyncHandler } from "@casey/runtime";
import { z } from "zod";
import { principal } from "../middleware/auth.middleware";

export function repositoryController(service: InstallationService) {
    const listRepositories = asyncHandler(async (req, res) => {
        const rows = await service.listRepositories(principal(req));
        const page = z.coerce.number().int().min(1).max(100000).optional().parse(req.query.page);
        const limit = z.coerce.number().int().min(1).max(100).default(20).parse(req.query.limit);
        if (page) {
            res.set("X-Total-Count", String(rows.length));
            res.json(
                new ApiResponse(200, "Repositories", rows.slice((page - 1) * limit, page * limit)),
            );
            return;
        }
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
