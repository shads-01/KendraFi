import { describe, expect, it, vi } from "vitest";

// Shop approval guard (design §10): status mapping, locked read order, and error mapping.
vi.mock("server-only", () => ({}));

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function fakeTx(rows: { id: string; status: string }[]) {
  const queryRaw = vi.fn().mockResolvedValue(rows);
  return { tx: { $queryRaw: queryRaw } as never, queryRaw };
}

describe("shopBlockOf", () => {
  it("APPROVED may commit; each other state has its own code", async () => {
    const { shopBlockOf } = await import("@/lib/shop-status");
    expect(shopBlockOf("APPROVED")).toBeNull();
    expect(shopBlockOf("SUSPENDED")).toEqual({ error: "SHOP_SUSPENDED", status: 403 });
    expect(shopBlockOf("REJECTED")).toEqual({ error: "SHOP_VERIFICATION_REJECTED", status: 403 });
    expect(shopBlockOf("PENDING_REVIEW")).toEqual({ error: "SHOP_VERIFICATION_PENDING", status: 403 });
    expect(shopBlockOf("PENDING")).toEqual({ error: "SHOP_VERIFICATION_PENDING", status: 403 });
  });
});

describe("lockShopsInTx", () => {
  it("returns null when every shop is APPROVED", async () => {
    const { lockShopsInTx } = await import("@/lib/shop-status");
    const { tx } = fakeTx([{ id: A, status: "APPROVED" }, { id: B, status: "APPROVED" }]);
    expect(await lockShopsInTx(tx, [B, A])).toBeNull();
  });

  it("a suspended shop blocks the commitment with SHOP_SUSPENDED", async () => {
    const { lockShopsInTx } = await import("@/lib/shop-status");
    const { tx } = fakeTx([{ id: A, status: "APPROVED" }, { id: B, status: "SUSPENDED" }]);
    expect(await lockShopsInTx(tx, [A, B])).toEqual({ error: "SHOP_SUSPENDED", status: 403 });
  });

  it("a shop that does not exist is treated as not approved", async () => {
    const { lockShopsInTx } = await import("@/lib/shop-status");
    const { tx } = fakeTx([{ id: A, status: "APPROVED" }]);
    expect(await lockShopsInTx(tx, [A, B])).toEqual({ error: "SHOP_VERIFICATION_PENDING", status: 403 });
  });

  it("passes the ids sorted and de-duplicated to one locking query (DB ORDER BY is not exercised here)", async () => {
    const { lockShopsInTx } = await import("@/lib/shop-status");
    const { tx, queryRaw } = fakeTx([{ id: A, status: "APPROVED" }, { id: B, status: "APPROVED" }]);
    await lockShopsInTx(tx, [B, A, B]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const bound = queryRaw.mock.calls[0].slice(1);
    expect(bound).toEqual([[A, B]]);
  });

  it("an empty list locks nothing and does not query", async () => {
    const { lockShopsInTx } = await import("@/lib/shop-status");
    const { tx, queryRaw } = fakeTx([]);
    expect(await lockShopsInTx(tx, [])).toBeNull();
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe("assertShopsApprovedInTx and error mapping", () => {
  it("throws a ShopStatusError carrying the shop's code", async () => {
    const { assertShopsApprovedInTx, ShopStatusError } = await import("@/lib/shop-status");
    const { tx } = fakeTx([{ id: A, status: "SUSPENDED" }]);
    const err = await assertShopsApprovedInTx(tx, [A]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ShopStatusError);
    expect((err as InstanceType<typeof ShopStatusError>).code).toBe("SHOP_SUSPENDED");
  });

  it("shopErrorResponse maps ShopStatusError to JSON and ignores other errors", async () => {
    const { ShopStatusError, shopErrorResponse, commitmentFail } = await import("@/lib/shop-status");
    const res = shopErrorResponse(new ShopStatusError("round_closed", 409));
    expect(res?.status).toBe(409);
    expect(await res!.json()).toEqual({ error: "round_closed" });
    expect(shopErrorResponse(new Error("boom"))).toBeNull();
    expect(commitmentFail(new ShopStatusError("SHOP_SUSPENDED", 403))).toEqual({ error: "SHOP_SUSPENDED", status: 403 });
    expect(commitmentFail(new Error("x"))).toBeNull();
  });
});
