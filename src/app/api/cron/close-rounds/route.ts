import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { dueWhere, settleIfDue } from "@/lib/loan-requests";
import { prisma } from "@/lib/prisma";

// ADR-0004 / ADR-0008: the scheduled closer for bidding rounds and expired invite/consent windows.
// Vercel Cron calls GET with `Authorization: Bearer $CRON_SECRET`. Idempotent: every change is status-guarded.
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "cron_not_configured" }, { status: 503 });
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const due = await prisma.loanRequest.findMany({ where: dueWhere(), select: { id: true }, take: 100 });
  let failed = 0;
  for (const d of due) {
    await settleIfDue(d.id).catch((e) => {
      failed += 1;
      console.error("settle failed", d.id, e);
    });
  }
  return NextResponse.json({ checked: due.length, failed });
}

export const GET = run;
export const POST = run;
