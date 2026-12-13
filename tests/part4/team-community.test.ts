import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requirePermission: vi.fn(), findUnique: vi.fn(), findMany: vi.fn() }));
vi.mock("@/lib/auth-context", async (orig) => {
  const real = await orig<typeof import("@/lib/auth-context")>();
  return { ...real, requirePermission: mocks.requirePermission };
});
vi.mock("@/lib/prisma", () => ({ prisma: { shopProfile: { findUnique: mocks.findUnique, findMany: mocks.findMany } } }));

import { AuthzError } from "@/lib/auth-context";
import { GET } from "@/app/api/team/community/route";

const SHOPS = [
  { id: "p1", shopName: "Kamal Rice Agency", fullName: "Kamal Hossain", shopAddress: "D-1", organizationId: "org-1", user: { role: "OWNER" } },
  { id: "p2", shopName: "Watson Store", fullName: "Andrew Watson", shopAddress: "D-9", organizationId: "org-2", user: { role: "OWNER" } },
];

describe("GET /api/team/community", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePermission.mockResolvedValue({ organization: { id: "org-2" }, role: "OWNER" });
    mocks.findUnique.mockResolvedValue({ community: "KARWAN_BAZAR" });
    mocks.findMany.mockResolvedValue(SHOPS);
  });

  it("needs a signed-in member", async () => {
    mocks.requirePermission.mockRejectedValue(new AuthzError(401, "unauthenticated"));
    expect((await GET()).status).toBe(401);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("lists every shop of the caller's community with its owner's role, marking the caller's own", async () => {
    const body = await (await GET()).json();
    expect(mocks.findMany.mock.calls[0][0].where).toMatchObject({ community: "KARWAN_BAZAR" });
    expect(body.shops).toEqual([
      { id: "p1", shopName: "Kamal Rice Agency", ownerName: "Kamal Hossain", shopAddress: "D-1", role: "OWNER", isYou: false },
      { id: "p2", shopName: "Watson Store", ownerName: "Andrew Watson", shopAddress: "D-9", role: "OWNER", isYou: true },
    ]);
  });

  it("selects no private field (email, NID, MFS number, documents)", async () => {
    await GET();
    const select = mocks.findMany.mock.calls[0][0].select;
    for (const key of ["nidNumber", "mfsNumber", "tradeLicenceNumber", "documents", "dateOfBirth"]) expect(select[key]).toBeUndefined();
    expect(select.user.select).toEqual({ role: true });
  });

  it("an account without a shop sees the one community there is", async () => {
    mocks.findUnique.mockResolvedValue(null);
    expect((await (await GET()).json()).community).toBe("KARWAN_BAZAR");
  });
});
