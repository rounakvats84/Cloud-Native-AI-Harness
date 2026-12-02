import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { AuthError, authService } from "../auth";

const registerSchema = z.object({
  email: z.string().email("Valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
});

const loginSchema = z.object({
  email: z.string().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export const authRouter = Router();

authRouter.post("/register", async (req: Request, res: Response) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid registration payload",
      details: parsed.error.issues,
    });
    return;
  }

  try {
    const result = await authService.register(parsed.data);
    res.status(201).json(result);
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error("[auth:register] Unexpected error:", err);
    res.status(500).json({ error: "Registration failed." });
  }
});

authRouter.post("/login", async (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid login payload",
      details: parsed.error.issues,
    });
    return;
  }

  try {
    const result = await authService.login(parsed.data);
    res.status(200).json(result);
  } catch (err: unknown) {
    if (err instanceof AuthError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error("[auth:login] Unexpected error:", err);
    res.status(500).json({ error: "Authentication failed." });
  }
});
