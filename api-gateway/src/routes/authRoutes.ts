import { Router } from "express";
import { z } from "zod";
import { login, register } from "../controllers/authController";
import { validateRequest } from "../middleware/validateRequest";

const registerBodySchema = z.object({
  email: z.string().email("Valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  firstName: z.string().min(1).max(100).optional(),
  lastName: z.string().min(1).max(100).optional(),
});

const loginBodySchema = z.object({
  email: z.string().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export const authRouter = Router();

authRouter.post(
  "/register",
  validateRequest({ body: registerBodySchema }),
  register
);
authRouter.post("/login", validateRequest({ body: loginBodySchema }), login);
