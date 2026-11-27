import { NextRequest, NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const data = await callPythonBackend("/api/kendra/appeal", body);
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to submit appeal" },
      { status }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const facilityId = req.nextUrl.searchParams.get("facility_id");
    const endpoint = facilityId
      ? `/api/kendra/appeals?facility_id=${encodeURIComponent(facilityId)}`
      : "/api/kendra/appeals";
    const data = await callPythonBackend(endpoint, "", { method: "GET" });
    return NextResponse.json(data);
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load appeals" },
      { status }
    );
  }
}
