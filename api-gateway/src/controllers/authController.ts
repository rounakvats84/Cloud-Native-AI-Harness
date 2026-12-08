import { createClerkClient } from "@clerk/backend";
import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import {
  BadRequestError,
  ConflictError,
  HttpError,
  UnauthorizedError,
} from "../middleware/errorHandler";

const SESSION_TOKEN_TTL_SECONDS = 3600;

const clerkClient = createClerkClient({
  secretKey: env.CLERK_SECRET_KEY,
  publishableKey: env.CLERK_PUBLISHABLE_KEY,
});

interface ClerkErrorItem {
  code?: string;
  message?: string;
  longMessage?: string;
}

interface ClerkApiError {
  status?: number;
  errors?: ClerkErrorItem[];
}

function asClerkApiError(err: unknown): ClerkApiError | null {
  if (!err || typeof err !== "object") {
    return null;
  }
  const candidate = err as ClerkApiError;
  if (Array.isArray(candidate.errors) || typeof candidate.status === "number") {
    return candidate;
  }
  return null;
}

async function mintSessionToken(userId: string): Promise<string> {
  const session = await clerkClient.sessions.createSession({ userId });
  const tokenResponse = await clerkClient.sessions.getToken(
    session.id,
    undefined,
    SESSION_TOKEN_TTL_SECONDS
  );

  if (!tokenResponse?.jwt) {
    throw new HttpError(500, "Failed to mint Clerk session token.");
  }

  return tokenResponse.jwt;
}

export async function register(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { email, password, firstName, lastName } = req.body as {
      email: string;
      password: string;
      firstName?: string;
      lastName?: string;
    };

    const normalizedEmail = email.trim().toLowerCase();

    let user;
    try {
      user = await clerkClient.users.createUser({
        emailAddress: [normalizedEmail],
        password,
        ...(firstName ? { firstName } : {}),
        ...(lastName ? { lastName } : {}),
      });
    } catch (err: unknown) {
      const clerkErr = asClerkApiError(err);
      const firstError = clerkErr?.errors?.[0];

      if (
        firstError?.code === "form_identifier_exists" ||
        firstError?.message?.toLowerCase().includes("already exists") ||
        firstError?.message?.toLowerCase().includes("taken")
      ) {
        throw new ConflictError("An account with this email already exists.");
      }

      if (clerkErr?.status === 422 || firstError) {
        throw new BadRequestError(
          firstError?.longMessage ||
            firstError?.message ||
            "Invalid registration details."
        );
      }

      throw err;
    }

    const token = await mintSessionToken(user.id);
    const primaryEmail =
      user.emailAddresses[0]?.emailAddress ?? normalizedEmail;

    res.status(201).json({
      userId: user.id,
      email: primaryEmail,
      token,
    });
  } catch (err: unknown) {
    next(err);
  }
}

export async function login(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const { email, password } = req.body as {
      email: string;
      password: string;
    };

    const normalizedEmail = email.trim().toLowerCase();
    const invalidCredentials = () =>
      new UnauthorizedError("Invalid email or password.");

    const userList = await clerkClient.users.getUserList({
      emailAddress: [normalizedEmail],
      limit: 1,
    });

    const user = userList.data[0];
    if (!user) {
      throw invalidCredentials();
    }

    try {
      const verification = await clerkClient.users.verifyPassword({
        userId: user.id,
        password,
      });

      if (!verification.verified) {
        throw invalidCredentials();
      }
    } catch (err: unknown) {
      if (err instanceof HttpError) {
        throw err;
      }
      throw invalidCredentials();
    }

    const token = await mintSessionToken(user.id);
    const primaryEmail =
      user.emailAddresses[0]?.emailAddress ?? normalizedEmail;

    res.status(200).json({
      userId: user.id,
      email: primaryEmail,
      token,
    });
  } catch (err: unknown) {
    next(err);
  }
}
