import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  ageOn,
  checkDocument,
  normalizeMfsNumber,
  validateShopProfile,
} from "@/lib/shop-onboarding";

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  getAuthContext: vi.fn(),
  inviteFindFirst: vi.fn(),
  profileFindUnique: vi.fn(),
  profileCreate: vi.fn(),
  callPythonBackend: vi.fn(),
}));

vi.mock("@/lib/auth-context", async (orig) => {
  const real = await orig<typeof import("@/lib/auth-context")>();
  return {
    ...real,
    isAuthConfigured: () => true,
    createAuthServerClient: () => ({ auth: { signUp: mocks.signUp } }),
    getAuthContext: mocks.getAuthContext,
  };
});
vi.mock("@/lib/prisma", () => {
  const tx = {
    user: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({ id: "user-1" }) },
    invite: { findFirst: vi.fn().mockResolvedValue(null), update: vi.fn() },
    organization: { create: vi.fn().mockResolvedValue({ id: "org-1" }) },
    shopProfile: { create: mocks.profileCreate },
  };
  return {
    prisma: {
      invite: { findFirst: mocks.inviteFindFirst },
      shopProfile: { findUnique: mocks.profileFindUnique },
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    },
  };
});
vi.mock("@/lib/zerotrust", () => ({
  callPythonBackend: mocks.callPythonBackend,
  PythonBackendError: class extends Error { status = 502; },
}));

import { POST as signup } from "@/app/api/auth/signup/route";
import { POST as quote } from "@/app/api/kendra/quote/route";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
const TODAY = new Date("2026-12-11T00:00:00Z");

const PROFILE = {
  fullName: "Rahim Uddin",
  dateOfBirth: "1990-04-15",
  shopName: "Rahim Store",
  community: "KARWAN_BAZAR",
  shopAddress: "Karwan Bazar D-14",
  mfsNumber: "+880 1712-345678",
  nidNumber: "1234567890",
  tradeLicenceNumber: "dncc-2026/0042",
};

function signupForm(overrides: Record<string, string> = {}, docs: Record<string, Uint8Array> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ email: "Rahim@Example.com", password: "longenough1", ...PROFILE, ...overrides })) {
    form.set(k, v);
  }
  const files = { TRADE_LICENCE: PDF, NID_FRONT: PNG, NID_BACK: PNG, ...docs };
  for (const [kind, bytes] of Object.entries(files)) form.set(kind, new File([bytes], `${kind}.bin`, { type: "image/png" }));
  return signup(new NextRequest("http://localhost/api/auth/signup", { method: "POST", body: form }));
}

describe("shop onboarding validation", () => {
  it("normalizes Bangladeshi MFS numbers and rejects others", () => {
    expect(normalizeMfsNumber("+880 1712-345678")).toBe("01712345678");
    expect(normalizeMfsNumber("8801912345678")).toBe("01912345678");
    expect(normalizeMfsNumber("01212345678")).toBeNull();
    expect(normalizeMfsNumber("0171234567")).toBeNull();
  });

  it("computes age on a date and refuses impossible dates", () => {
    expect(ageOn("2008-12-11", TODAY)).toBe(18);
    expect(ageOn("2008-12-12", TODAY)).toBe(17);
    expect(ageOn("2001-02-29", TODAY)).toBeNull();
  });

  it("returns a code for every bad field", () => {
    const { errors } = validateShopProfile(
      { ...PROFILE, dateOfBirth: "2010-01-01", community: "DHANMONDI", nidNumber: "123", mfsNumber: "999", fullName: " " },
      TODAY,
    );
    expect(errors).toEqual({
      fullName: "invalid_full_name",
      dateOfBirth: "under_18",
      community: "invalid_community",
      nidNumber: "invalid_nid_number",
      mfsNumber: "invalid_mfs_number",
    });
    const ok = validateShopProfile(PROFILE, TODAY);
    expect(ok.errors).toEqual({});
    expect(ok.input).toMatchObject({ mfsNumber: "01712345678", tradeLicenceNumber: "DNCC-2026/0042" });
  });

  it("trusts file bytes, not the declared type", () => {
    expect(checkDocument(PNG)).toEqual({ mimeType: "image/png" });
    expect(checkDocument(new TextEncoder().encode("<script>"))).toEqual({ error: "document_type_not_allowed" });
    expect(checkDocument(new Uint8Array(5 * 1024 * 1024 + 1).fill(0xff))).toEqual({ error: "document_too_large" });
  });
});

describe("POST /api/auth/signup with a shop profile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inviteFindFirst.mockResolvedValue(null);
    mocks.profileFindUnique.mockResolvedValue(null);
    mocks.signUp.mockResolvedValue({ data: { user: { id: "auth-1" }, session: null }, error: null });
  });

  it("refuses an incomplete profile before any account is created", async () => {
    const res = await signupForm({ community: "" }, { NID_BACK: new Uint8Array() });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.fields).toMatchObject({ community: "invalid_community", NID_BACK: "document_missing" });
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("refuses an NID that is already registered, before sign-up", async () => {
    mocks.profileFindUnique.mockResolvedValue({ id: "other" });
    const res = await signupForm();
    expect((await res.json()).fields).toEqual({ nidNumber: "nid_in_use" });
    expect(mocks.signUp).not.toHaveBeenCalled();
  });

  it("stores the profile pending review with all three documents", async () => {
    const res = await signupForm();
    expect(res.status).toBe(200);
    expect((await res.json()).shop_status).toBe("PENDING_REVIEW");
    const { data } = mocks.profileCreate.mock.calls[0][0];
    expect(data).toMatchObject({ shopName: "Rahim Store", community: "KARWAN_BAZAR", mfsNumber: "01712345678", organizationId: "org-1", userId: "user-1" });
    expect(data.documents.create.map((d: { kind: string; mimeType: string }) => `${d.kind}:${d.mimeType}`)).toEqual([
      "TRADE_LICENCE:application/pdf",
      "NID_FRONT:image/png",
      "NID_BACK:image/png",
    ]);
  });

  it("lets an invited team member join with email and password only", async () => {
    mocks.inviteFindFirst.mockResolvedValue({ id: "inv-1" });
    const res = await signup(new NextRequest("http://localhost/api/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email: "member@example.com", password: "longenough1" }),
      headers: { "Content-Type": "application/json" },
    }));
    expect(res.status).toBe(200);
    expect(mocks.profileCreate).not.toHaveBeenCalled();
  });
});

describe("POST /api/kendra/quote borrowing gate", () => {
  const ask = () => quote(new NextRequest("http://localhost/api/kendra/quote", {
    method: "POST",
    body: JSON.stringify({ custom_text: "25000 taka rice for 15 days", borrower_agent_id: "AGT-01" }),
    headers: { "Content-Type": "application/json" },
  }));

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.callPythonBackend.mockResolvedValue({ status: "QUOTED" });
    mocks.getAuthContext.mockResolvedValue({ organization: { id: "org-1" } });
  });

  it("403 for a signed-in shop still under review", async () => {
    mocks.profileFindUnique.mockResolvedValue({ status: "PENDING_REVIEW" });
    const res = await ask();
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("SHOP_VERIFICATION_PENDING");
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });

  it("quotes for an approved shop and for signed-out visitors", async () => {
    mocks.profileFindUnique.mockResolvedValue({ status: "APPROVED" });
    expect((await ask()).status).toBe(200);
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await ask()).status).toBe(200);
    expect(mocks.callPythonBackend).toHaveBeenCalledTimes(2);
  });
});
