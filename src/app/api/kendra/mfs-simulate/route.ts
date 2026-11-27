import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      provider?: string;
      provider_tx_id?: string;
      facility_id?: string;
      borrower_agent_id?: string;
      amount_bdt?: number;
      msisdn_masked?: string;
    };

    const provider = (body.provider || "BKASH").trim().toUpperCase();
    const providerTxId = (body.provider_tx_id || "").trim().toUpperCase();
    const facilityId = (body.facility_id || "").trim();
    const amountBdt = Number(body.amount_bdt || 0);
    const timestamp = (Date.now() / 1000).toFixed(3);

    const secret =
      process.env[`MFS_${provider}_WEBHOOK_SECRET`] ||
      process.env.MFS_WEBHOOK_SECRET ||
      (process.env.KENDRA_ENV !== "production" ? "kendra-dev-mfs-webhook-secret-2026" : "");

    if (!secret) {
      return NextResponse.json(
        { error: "Missing server MFS webhook secret configuration" },
        { status: 500 }
      );
    }

    const canonical = `${timestamp}.${provider}.${providerTxId}.${facilityId}.${amountBdt.toFixed(2)}`;
    const mfsSig = crypto.createHmac("sha256", secret).update(canonical, "utf-8").digest("hex");

    const data = await callPythonBackend("/api/kendra/mfs-webhook", body, {
      headers: {
        "X-MFS-Signature": mfsSig,
        "X-MFS-Timestamp": timestamp,
      },
    });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to dispatch MFS installment sweep" },
      { status }
    );
  }
}
