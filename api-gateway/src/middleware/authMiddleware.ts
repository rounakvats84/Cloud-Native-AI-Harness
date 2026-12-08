import { verifyToken } from "@clerk/backend";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";

export interface RequestAuth {
  userId: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuth;
    }
  }
}

export async function authMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({
      error: "Unauthorized: Missing or malformed Authorization Bearer token.",
    });
    return;
  }

  const token = authHeader.slice("Bearer ".length).trim();
  if (!token) {
    res.status(401).json({
      error: "Unauthorized: Missing Bearer token.",
    });
    return;
  }

  try {
    const payload = await verifyToken(token, {
      secretKey: env.CLERK_SECRET_KEY,
    });

    if (!payload?.sub) {
      res.status(401).json({
        error: "Unauthorized: Token missing subject claim.",
      });
      return;
    }

    req.auth = { userId: payload.sub };
    next();
  } catch {
    res.status(401).json({
      error: "Unauthorized: Invalid or expired authentication token.",
    });
  }
}
