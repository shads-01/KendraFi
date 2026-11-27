import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

export async function GET(req: NextRequest) {
  try {
    const facilityId = req.nextUrl.searchParams.get("facility_id");
    const endpoint = facilityId
      ? `/api/kendra/ledger?facility_id=${encodeURIComponent(facilityId)}`
      : "/api/kendra/ledger";
    const data = await callPythonBackend(endpoint, "", { method: "GET" });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load credit ledger" },
      { status }
    );
  }
}
