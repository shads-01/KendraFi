import { NextResponse } from "next/server";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

// Deployment modes (chain, MFS, weather attestor, perception) so screens label their evidence.
export async function GET() {
  try {
    return NextResponse.json(await callPythonBackend("/api/kendra/environment", {}, { method: "GET" }));
  } catch (error: unknown) {
    const status = error instanceof PythonBackendError ? error.status : 500;
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to fetch environment" },
      { status },
    );
  }
}
