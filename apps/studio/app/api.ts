import type { z } from "zod";

export class ApiError extends Error {
    constructor(
        public status: number,
        message: string,
    ) {
        super(message);
    }
}

export async function api<T>(
    path: string,
    schema: z.ZodType<T>,
    options: RequestInit = {},
): Promise<T> {
    const response = await fetch(`/api/v1${path}`, {
        ...options,
        credentials: "same-origin",
        cache: "no-store",
    });
    if (!response.ok) throw new ApiError(response.status, "Unable to complete the request");
    const result: unknown = await response.json();
    if (!result || typeof result !== "object" || !("data" in result))
        throw new Error("Invalid response");
    return schema.parse(result.data);
}
