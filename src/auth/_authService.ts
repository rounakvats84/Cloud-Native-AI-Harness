import { clerkClient } from "./_clerkClient";

const SESSION_TOKEN_TTL_SECONDS = 3600;

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export interface RegisterInput {
  email: string;
  password: string;
  firstName?: string;
  lastName?: string;
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthResult {
  userId: string;
  email: string;
  token: string;
}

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
    throw new AuthError("Failed to mint Clerk session token.", 500);
  }

  return tokenResponse.jwt;
}

export async function registerUser(input: RegisterInput): Promise<AuthResult> {
  const normalizedEmail = input.email.trim().toLowerCase();

  let user;
  try {
    user = await clerkClient.users.createUser({
      emailAddress: [normalizedEmail],
      password: input.password,
      ...(input.firstName ? { firstName: input.firstName } : {}),
      ...(input.lastName ? { lastName: input.lastName } : {}),
    });
  } catch (err: unknown) {
    const clerkErr = asClerkApiError(err);
    const firstError = clerkErr?.errors?.[0];

    if (
      firstError?.code === "form_identifier_exists" ||
      firstError?.message?.toLowerCase().includes("already exists") ||
      firstError?.message?.toLowerCase().includes("taken")
    ) {
      throw new AuthError("An account with this email already exists.", 409);
    }

    if (clerkErr?.status === 422 || firstError) {
      throw new AuthError(
        firstError?.longMessage ||
          firstError?.message ||
          "Invalid registration details.",
        400
      );
    }

    throw err;
  }

  const token = await mintSessionToken(user.id);
  const primaryEmail =
    user.emailAddresses[0]?.emailAddress ?? normalizedEmail;

  return {
    userId: user.id,
    email: primaryEmail,
    token,
  };
}

export async function loginUser(input: LoginInput): Promise<AuthResult> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const invalidCredentials = () =>
    new AuthError("Invalid email or password.", 401);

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
      password: input.password,
    });

    if (!verification.verified) {
      throw invalidCredentials();
    }
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      throw err;
    }
    throw invalidCredentials();
  }

  const token = await mintSessionToken(user.id);
  const primaryEmail =
    user.emailAddresses[0]?.emailAddress ?? normalizedEmail;

  return {
    userId: user.id,
    email: primaryEmail,
    token,
  };
}

export const authService = {
  register: registerUser,
  login: loginUser,
};
