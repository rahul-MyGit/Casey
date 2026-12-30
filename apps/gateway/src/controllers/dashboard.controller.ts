import { Billing, credential, ProviderError } from "@casey/ai";
import { ApiResponse, asyncHandler, CustomError } from "@casey/runtime";
import { z } from "zod";
import { principal } from "../middleware/auth.middleware";
import type { AuthService } from "../service/auth.service";
import { DashboardService } from "../service/dashboard.service";

const repository = z.string().regex(/^[1-9]\d{0,19}$/);
const positive = z.coerce.number().int().positive().max(2147483647);
const options = z.strictObject({
    enabled: z.boolean(),
    drafts: z.boolean(),
    gifs: z.boolean(),
    confidence: z.number().min(0).max(1),
});
export function dashboardController(auth: AuthService) {
    const service = new DashboardService(auth);
    const overview = asyncHandler(async (req, res) => {
        const { page, days, run, number } = z
            .object({
                page: positive.max(100000).default(1),
                days: positive.max(90).default(30),
                run: z.uuid().optional(),
                number: positive.optional(),
            })
            .parse(req.query);
        const data = await service.overview(
            principal(req),
            repository.parse(req.params.id),
            page,
            days,
            run,
            number,
        );
        res.json(new ApiResponse(200, "Overview", data));
    });
    const settings = asyncHandler(async (req, res) => {
        await service.settings(
            principal(req),
            repository.parse(req.params.id),
            options.parse(req.body),
        );
        res.json(new ApiResponse(200, "Settings saved", true));
    });
    const rerun = asyncHandler(async (req, res) => {
        await service.rerun(
            principal(req),
            repository.parse(req.params.id),
            positive.parse(req.params.number),
        );
        res.json(new ApiResponse(202, "Review queued", true));
    });
    const key = asyncHandler(async (req, res) => {
        const billing = new Billing(auth.storage, principal(req).user.id);
        try {
            if (req.method === "DELETE") await billing.remove();
            else await billing.save(credential.parse(req.body));
        } catch (error) {
            if (error instanceof ProviderError) throw new CustomError(422, error.code);
            throw error;
        }
        res.json(new ApiResponse(200, "Key updated", true));
    });
    return { overview, settings, rerun, key };
}
