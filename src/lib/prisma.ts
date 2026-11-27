import "server-only";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

// Prisma 7 removed the built-in query engine: a driver adapter is mandatory.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

const connectionString = process.env.DATABASE_URL ?? "";
const isLocalDb =
  connectionString.includes("localhost") ||
  connectionString.includes("127.0.0.1") ||
  connectionString.includes("sslmode=disable");

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter: new PrismaPg(
      new Pool({
        connectionString,
        // Vercel's Node trust store rejects the Supabase pooler's certificate
        // chain (Prisma P1011 "self-signed certificate in certificate chain");
        // skip TLS only chain verification for remote DBs, never force SSL on localhost/CI Postgres.
        ...(isLocalDb ? {} : { ssl: { rejectUnauthorized: false } }),
      }),
    ),
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
