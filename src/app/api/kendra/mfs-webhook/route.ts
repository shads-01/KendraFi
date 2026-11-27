import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const forwardHeaders: Record<string, string> = {};
    const mfsSig = req.headers.get("x-mfs-signature");
    const mfsTs = req.headers.get("x-mfs-timestamp");
    if (mfsSig) forwardHeaders["X-MFS-Signature"] = mfsSig;
    if (mfsTs) forwardHeaders["X-MFS-Timestamp"] = mfsTs;

    const data = await callPythonBackend("/api/kendra/mfs-webhook", body, {
      headers: forwardHeaders,
    });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to process MFS webhook" },
      { status }
    );
  }
}
