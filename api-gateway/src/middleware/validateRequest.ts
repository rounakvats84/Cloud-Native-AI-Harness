import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import { BadRequestError } from "./errorHandler";

interface ValidationSchemas {
  body?: ZodType;
  params?: ZodType;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (schemas.params) {
      const parsedParams = schemas.params.safeParse(req.params);
      if (!parsedParams.success) {
        next(
          new BadRequestError(
            "Invalid route parameters",
            parsedParams.error.issues
          )
        );
        return;
      }
    }

    if (schemas.body) {
      const parsedBody = schemas.body.safeParse(req.body);
      if (!parsedBody.success) {
        next(
          new BadRequestError(
            "Invalid request payload",
            parsedBody.error.issues
          )
        );
        return;
      }
      req.body = parsedBody.data;
    }

    next();
  };
}
