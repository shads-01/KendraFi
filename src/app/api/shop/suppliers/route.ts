import { NextResponse } from "next/server";
import { ownShop } from "@/lib/shop-loan";
import { callPythonBackend, PythonBackendError } from "@/lib/zerotrust";

// The KYB-registered suppliers a loan can pay, and whether the AI invoice reader is on.
export async function GET() {
  const { ctx } = await ownShop();
  if (!ctx) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    return NextResponse.json(await callPythonBackend("/api/kendra/suppliers", {}, { method: "GET" }));
  } catch (err) {
    const status = err instanceof PythonBackendError ? err.status : 502;
    return NextResponse.json({ error: "suppliers_unavailable" }, { status });
  }
}
