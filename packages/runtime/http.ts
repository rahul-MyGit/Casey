import type { ErrorRequestHandler, NextFunction, Request, RequestHandler, Response } from "express";
import { ZodError } from "zod";

export class ApiResponse<T> {
    constructor(
        public status: number,
        public message: string,
        public data: T,
    ) {}
}

export class CustomError extends Error {
    constructor(
        public status: number,
        message: string,
    ) {
        super(message);
    }
}

export function asyncHandler(
    handler: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): RequestHandler {
    return (req, res, next) => handler(req, res, next).catch(next);
}

export const handleError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    let failure = new CustomError(500, "Request failed");
    if (error instanceof CustomError) failure = error;
    if (error instanceof ZodError || error instanceof SyntaxError)
        failure = new CustomError(400, "Invalid request");
    if (error instanceof Error && "status" in error && error.status === 413)
        failure = new CustomError(413, "Payload too large");
    res.status(failure.status).json(new ApiResponse(failure.status, failure.message, null));
};
