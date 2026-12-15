import { PrismaNeon } from "@prisma/adapter-neon";
import { env } from "../config/env";
import {
  JobStatus,
  MessageRole,
  Prisma,
  PrismaClient,
} from "./_generated/client";

const adapter = new PrismaNeon({
  connectionString: env.DATABASE_URL,
});

export const prisma = new PrismaClient({ adapter });

export { JobStatus, MessageRole, Prisma };

export async function initDatabase(): Promise<void> {
  await prisma.$queryRaw`SELECT 1`;
}

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}

export async function closeDatabase(): Promise<void> {
  await prisma.$disconnect();
}
