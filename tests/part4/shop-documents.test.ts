import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({ ownShop: vi.fn(), count: vi.fn(), create: vi.fn() }));
vi.mock("@/lib/shop-loan", () => ({ ownShop: mocks.ownShop }));
vi.mock("@/lib/prisma", () => ({ prisma: { requestDocument: { count: mocks.count, create: mocks.create } } }));

import { POST } from "@/app/api/shop/documents/route";

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
const upload = (bytes: Uint8Array<ArrayBuffer> | null, name = "licence.pdf") => {
  const form = new FormData();
  if (bytes) form.set("document", new File([bytes], name));
  return new NextRequest("http://localhost/api/shop/documents", { method: "POST", body: form });
};
const approved = { ctx: { user: { id: "u" } }, shop: { id: "shop-1", status: "APPROVED", shopName: "Karim Store", organizationId: "org-1" } };

describe("POST /api/shop/documents", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.ownShop.mockResolvedValue(approved);
    mocks.count.mockResolvedValue(0);
    mocks.create.mockImplementation(({ data }) =>
      Promise.resolve({ id: "doc-1", fileName: data.fileName, mimeType: data.mimeType, sizeBytes: data.sizeBytes }));
  });

  it("needs a signed-in user with an approved shop", async () => {
    mocks.ownShop.mockResolvedValue({ ctx: null, shop: null });
    expect((await POST(upload(PDF))).status).toBe(401);
    mocks.ownShop.mockResolvedValue({ ctx: approved.ctx, shop: null });
    expect((await POST(upload(PDF))).status).toBe(404);
    mocks.ownShop.mockResolvedValue({ ctx: approved.ctx, shop: { ...approved.shop, status: "PENDING_REVIEW" } });
    expect((await POST(upload(PDF))).status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("stores a PDF against the caller's own shop with its sniffed type", async () => {
    const res = await POST(upload(PDF));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ document: { id: "doc-1", fileName: "licence.pdf", mimeType: "application/pdf", sizeBytes: 8 } });
    expect(mocks.create.mock.calls[0][0].data).toMatchObject({ profileId: "shop-1", mimeType: "application/pdf", sizeBytes: 8 });
  });

  it("refuses missing, oversized and non-document files", async () => {
    expect((await POST(upload(null))).status).toBe(400);
    expect(await (await POST(upload(new Uint8Array(4 * 1024 * 1024 + 1).fill(0x25)))).json()).toEqual({ error: "document_too_large" });
    expect(await (await POST(upload(new TextEncoder().encode("<script>"), "x.pdf"))).json()).toEqual({ error: "document_type_not_allowed" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("caps uploads per shop per day", async () => {
    mocks.count.mockResolvedValue(30);
    expect((await POST(upload(PDF))).status).toBe(429);
    expect(mocks.create).not.toHaveBeenCalled();
  });
});
