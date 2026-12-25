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
  invoiceFindFirst: vi.fn(),
  historyFindFirst: vi.fn(),
  documentFindMany: vi.fn(),
  txUserFindFirst: vi.fn(),
  txShopFindFirst: vi.fn(),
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
    user: { findFirst: mocks.txUserFindFirst, create: vi.fn().mockResolvedValue({ id: "user-1" }), update: vi.fn() },
    invite: { findFirst: mocks.inviteFindFirst, update: vi.fn() },
    organization: { create: vi.fn().mockResolvedValue({ id: "org-1" }) },
    shopProfile: { create: mocks.profileCreate, findFirst: mocks.txShopFindFirst },
  };
  return {
    prisma: {
      invite: { findFirst: mocks.inviteFindFirst },
      shopProfile: { findUnique: mocks.profileFindUnique, create: mocks.profileCreate },
      invoiceDocument: { findFirst: mocks.invoiceFindFirst },
      shopSalesHistory: { findFirst: mocks.historyFindFirst },
      requestDocument: { findMany: mocks.documentFindMany },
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
import { POST as execute } from "@/app/api/kendra/execute/route";
import { POST as createShop } from "@/app/api/shop/profile/route";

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

function shopForm(overrides: Record<string, string> = {}) {
  const form = new FormData();
  for (const [k, v] of Object.entries({ ...PROFILE, ...overrides })) form.set(k, v);
  for (const [kind, bytes] of Object.entries({ TRADE_LICENCE: PDF, NID_FRONT: PNG, NID_BACK: PNG })) {
    form.set(kind, new File([bytes], `${kind}.bin`));
  }
  return createShop(new NextRequest("http://localhost/api/shop/profile", { method: "POST", body: form }));
}

describe("POST /api/shop/profile (an existing account registers its shop)", () => {
  const OWNER = { user: { id: "user-9", email: "a@b.c", name: null }, organization: { id: "org-9", name: "Old Org" }, role: "OWNER" };
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAuthContext.mockResolvedValue(OWNER);
    mocks.profileFindUnique.mockResolvedValue(null);
    mocks.profileCreate.mockResolvedValue({ id: "p-9" });
  });

  it("needs a signed-in owner whose organization has no shop yet", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await shopForm()).status).toBe(401);
    mocks.getAuthContext.mockResolvedValue({ ...OWNER, role: "MEMBER" });
    expect((await shopForm()).status).toBe(403);
    mocks.getAuthContext.mockResolvedValue(OWNER);
    mocks.profileFindUnique.mockResolvedValueOnce({ status: "APPROVED" });
    expect((await shopForm()).status).toBe(409);
    expect(mocks.profileCreate).not.toHaveBeenCalled();
  });

  it("validates like sign-up and refuses a registered NID", async () => {
    const bad = await shopForm({ community: "" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).fields).toMatchObject({ community: "invalid_community" });
    mocks.profileFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "other" });
    expect((await (await shopForm()).json()).fields).toEqual({ nidNumber: "nid_in_use" });
    expect(mocks.profileCreate).not.toHaveBeenCalled();
  });

  it("creates the shop for the caller's own organization, with its documents", async () => {
    const res = await shopForm({ organizationId: "someone-else", status: "REJECTED" });
    expect(res.status).toBe(201);
    const { data } = mocks.profileCreate.mock.calls[0][0];
    expect(data).toMatchObject({ shopName: "Rahim Store", organizationId: "org-9", userId: "user-9", status: "APPROVED" });
    expect(data.documents.create).toHaveLength(3);
  });
});

describe("POST /api/auth/signup with a shop profile", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.inviteFindFirst.mockResolvedValue(null);
    mocks.profileFindUnique.mockResolvedValue(null);
    mocks.signUp.mockResolvedValue({ data: { user: { id: "auth-1" }, session: null }, error: null });
    mocks.txUserFindFirst.mockResolvedValue(null);
    mocks.txShopFindFirst.mockResolvedValue(null);
  });

  it("an already-registered email is refused, never silently dropping the shop", async () => {
    // Supabase's stand-in user for a taken email carries a different id than the real account.
    mocks.txUserFindFirst.mockResolvedValue({ id: "u-old", authUserId: "auth-real", organizationId: "org-old", role: "OWNER" });
    const res = await signupForm();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("email_taken");
    expect(mocks.profileCreate).not.toHaveBeenCalled();
  });

  it("a repeated sign-up of the same unconfirmed account still stores its shop", async () => {
    mocks.txUserFindFirst.mockResolvedValue({ id: "u-old", authUserId: "auth-1", organizationId: "org-old", role: "OWNER" });
    const res = await signupForm();
    expect(res.status).toBe(200);
    expect(mocks.profileCreate.mock.calls[0][0].data).toMatchObject({ organizationId: "org-old", userId: "u-old", status: "APPROVED" });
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
    expect((await res.json()).shop_status).toBe("APPROVED");
    const { data } = mocks.profileCreate.mock.calls[0][0];
    expect(data).toMatchObject({ shopName: "Rahim Store", community: "KARWAN_BAZAR", mfsNumber: "01712345678", organizationId: "org-1", userId: "user-1" });
    expect(data.documents.create.map((d: { kind: string; mimeType: string }) => `${d.kind}:${d.mimeType}`)).toEqual([
      "TRADE_LICENCE:application/pdf",
      "NID_FRONT:image/png",
      "NID_BACK:image/png",
    ]);
  });

  it("lets an invited team member join with email and password only", async () => {
    mocks.inviteFindFirst.mockResolvedValue({ id: "inv-1", organizationId: "org-inv", role: "MEMBER" });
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

  const SHOP = { id: "p-1", status: "APPROVED", shopName: "Karim Store", organizationId: "org-1" };
  const askForShop = (extra: Record<string, unknown> = {}) => quote(new NextRequest("http://localhost/api/kendra/quote", {
    method: "POST",
    body: JSON.stringify({ invoice_id: "3f2a1c9e-1111-4222-8333-444455556666", supplier_id: "MEGHNA-01",
      amount_bdt: 30000, tenor_days: 30, ...extra }),
    headers: { "Content-Type": "application/json" },
  }));

  it("an approved shop is quoted on its own statement, never on browser-sent evidence", async () => {
    mocks.profileFindUnique.mockResolvedValue(SHOP);
    mocks.invoiceFindFirst.mockResolvedValue({ extraction: { invoice_number: "MG-1" } });
    mocks.historyFindFirst.mockResolvedValue({ cSubBdt: "1500.00", transfers: [{ date: "2026-11-01" }] });
    const res = await askForShop({ borrower_statement: { shop_ref: "someone-else" }, borrower_agent_id: "AGT-05" });
    expect(res.status).toBe(200);
    const [, sent] = mocks.callPythonBackend.mock.calls[0];
    expect(sent.borrower_agent_id).toBe("AGT-01");
    expect(sent.borrower_statement.shop_ref).toMatch(/^shop-[0-9a-f]{32}$/);
    expect(sent.borrower_statement.c_sub_bdt).toBe(1500);
    expect(sent.custom_text).toContain("Karim Store restock invoice MG-1 from supplier MEGHNA-01");
    expect(mocks.invoiceFindFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "3f2a1c9e-1111-4222-8333-444455556666", profileId: "p-1" },
    }));
  });

  it("a shop must name its invoice and have a sales history", async () => {
    mocks.profileFindUnique.mockResolvedValue(SHOP);
    expect((await ask()).status).toBe(400); // free text is the public demo, not a shop request
    mocks.invoiceFindFirst.mockResolvedValue(null);
    expect((await askForShop()).status).toBe(404);
    mocks.invoiceFindFirst.mockResolvedValue({ extraction: null });
    mocks.historyFindFirst.mockResolvedValue(null);
    const res = await askForShop();
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("SALES_HISTORY_REQUIRED");
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });

  it("supporting documents must be the shop's own and are named in the screened request text", async () => {
    const DOC = "9b1d2e3f-0000-4111-8222-333344445555";
    mocks.profileFindUnique.mockResolvedValue(SHOP);
    mocks.invoiceFindFirst.mockResolvedValue({ extraction: null });
    mocks.historyFindFirst.mockResolvedValue({ cSubBdt: "1500.00", transfers: [] });
    mocks.documentFindMany.mockResolvedValue([]); // another shop's id finds nothing here
    const foreign = await askForShop({ document_ids: [DOC] });
    expect(foreign.status).toBe(404);
    expect((await foreign.json()).error).toBe("DOCUMENT_NOT_FOUND");
    expect(mocks.documentFindMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: { in: [DOC] }, profileId: "p-1" },
    }));
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();

    mocks.documentFindMany.mockResolvedValue([{ fileName: "trade-licence.pdf" }]);
    const res = await askForShop({ document_ids: [DOC], note: "Eid rice stock" });
    expect(res.status).toBe(200);
    const [, sent] = mocks.callPythonBackend.mock.calls[0];
    expect(sent.custom_text).toContain("Owner request: Eid rice stock");
    expect(sent.custom_text).toContain("Supporting documents: trade-licence.pdf.");
  });

  it("signed-out visitors keep the public sandbox demo", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await ask()).status).toBe(200);
    expect(mocks.callPythonBackend).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/kendra/execute evidence", () => {
  const run = (body: Record<string, unknown>) => execute(new NextRequest("http://localhost/api/kendra/execute", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  }));
  const forged = { shop_ref: "shop-forged", c_sub_bdt: 0, transfers: [] };

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.callPythonBackend.mockResolvedValue({ status: "ACTIVE" });
  });

  it("signed out: browser-sent evidence is dropped and the demo runs as before", async () => {
    mocks.getAuthContext.mockResolvedValue(null);
    expect((await run({ scenario: "CUSTOM_LIVE", custom_text: "rice 25000", borrower_statement: forged })).status).toBe(200);
    expect(mocks.callPythonBackend.mock.calls[0][1]).not.toHaveProperty("borrower_statement");
  });

  it("signed-in shop: its own statement replaces anything the browser sent", async () => {
    mocks.getAuthContext.mockResolvedValue({ organization: { id: "org-1" } });
    mocks.profileFindUnique.mockResolvedValue({ id: "p-1", status: "APPROVED", shopName: "K", organizationId: "org-1" });
    mocks.historyFindFirst.mockResolvedValue({ cSubBdt: "900.00", transfers: [] });
    await run({ scenario: "CUSTOM_LIVE", quote: {}, quote_hash: "0x00", borrower_statement: forged });
    const sent = mocks.callPythonBackend.mock.calls[0][1];
    expect(sent.borrower_statement.shop_ref).not.toBe("shop-forged");
    expect(sent.borrower_statement.c_sub_bdt).toBe(900);
  });

  it("signed-in shop without a sales history cannot run a request", async () => {
    mocks.getAuthContext.mockResolvedValue({ organization: { id: "org-1" } });
    mocks.profileFindUnique.mockResolvedValue({ id: "p-1", status: "APPROVED", shopName: "K", organizationId: "org-1" });
    mocks.historyFindFirst.mockResolvedValue(null);
    expect((await run({ scenario: "CUSTOM_LIVE", custom_text: "x" })).status).toBe(409);
    expect(mocks.callPythonBackend).not.toHaveBeenCalled();
  });
});
