import { Request, Response, NextFunction } from 'express';
import { ZodType, ZodError } from 'zod';

function formatZodError(error: ZodError) {
  return error.issues.map((err) => ({
    field: err.path.join('.'),
    message: err.message,
  }));
}

export function validateBody(schema: ZodType) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({
        error: 'Validation failed',
        details: formatZodError(result.error),
      });
    }
    req.body = result.data;
    next();
  };
}

export function validateParams(schema: ZodType) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.params);
    if (!result.success) {
      return res.status(400).json({
        error: 'Invalid route parameters',
        details: formatZodError(result.error),
      });
    }
    (req as Request & { validatedParams?: unknown }).validatedParams = result.data;
    next();
  };
}

export function validateQuery(schema: ZodType) {
  return (req: Request, res: Response, next: NextFunction) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      return res.status(400).json({
        error: 'Invalid query parameters',
        details: formatZodError(result.error),
      });
    }
    (req as Request & { validatedQuery?: unknown }).validatedQuery = result.data;
    next();
  };
}
