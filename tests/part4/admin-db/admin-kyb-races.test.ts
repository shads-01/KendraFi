import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { replaceKybDocument } from "@/lib/kyb-documents";
import { decideShop, requestShopChanges, reviewKybDocument, viewKybDocument } from "@/lib/admin/actions/kyb";
import type { AdminContext } from "@/lib/admin/guard";
import { DOCUMENT_KINDS } from "@/lib/shop-onboarding";
import { META, auditFor, checked, cleanupShops, createShop, docOf, ensureAdmin } from "./admin-fixtures";

// Real PostgreSQL (Docker). Proves the design §9 lock/hash protocol with real
// row locks, transactions and concurrent connections — not mocked callbacks.

let A: AdminContext;
let B: AdminContext;

beforeAll(async () => {
  A = await ensureAdmin("kyb-reviewer-a", "REVIEWER");
  B = await ensureAdmin("kyb-reviewer-b", "REVIEWER");
});
beforeEach(cleanupShops);
afterAll(cleanupShops);

const NOTE = "Looks authentic and legible";
const REASON = "All documents check out fine";

async function viewAndVerifyAll(admin: AdminContext, profileId: string) {
  for (const kind of DOCUMENT_KINDS) {
    const v = await viewKybDocument(admin, profileId, kind, META);
    await reviewKybDocument(admin, profileId, kind, { decision: "VERIFIED", note: NOTE, expectedSha256: v.sha256 }, META);
  }
}

async function errorOf(p: Promise<unknown>) {
  return p.then(
    () => null,
    (e: { status?: number; code?: string }) => ({ status: e.status, code: e.code }),
  );
}

describe("upload status policy (replaceKybDocument)", () => {
  for (const [from, to] of [
    ["PENDING_REVIEW", "PENDING_REVIEW"],
    ["REJECTED", "PENDING_REVIEW"],
    ["APPROVED", "PENDING_REVIEW"],
    ["SUSPENDED", "SUSPENDED"],
  ] as const) {
    it(`${from} → ${to}`, async () => {
      const { profileId } = await createShop({ status: from, docStatus: "VERIFIED" });
      const res = await replaceKybDocument(profileId, "NID_FRONT", checked("new-front"));
      expect(res.shopStatus).toBe(to);
      const p = await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId }, select: { status: true } });
      expect(p.status).toBe(to);
    });
  }

  it("sets new bytes/hash, clears review fields and stamps reuploaded_at", async () => {
    const { profileId } = await createShop({ status: "APPROVED", docStatus: "VERIFIED" });
    await prisma.kybDocument.updateMany({ where: { profileId }, data: { reviewNote: "old", reviewedAt: new Date() } });
    const file = checked("replacement");
    const at = new Date("2026-12-15T09:00:00.000Z");
    await replaceKybDocument(profileId, "TRADE_LICENCE", file, at);
    const d = await docOf(profileId, "TRADE_LICENCE");
    expect(d).toMatchObject({ sha256: file.sha256, status: "PENDING_REVIEW", reviewNote: null, reviewedAt: null });
    expect(d.reuploadedAt?.toISOString()).toBe(at.toISOString());
    // Untouched kinds keep their state.
    expect((await docOf(profileId, "NID_BACK")).status).toBe("VERIFIED");
  });

  it("a first upload of a missing kind creates it without a re-upload flag", async () => {
    const { profileId } = await createShop({ status: "APPROVED", docStatus: { TRADE_LICENCE: "VERIFIED", NID_FRONT: "VERIFIED", NID_BACK: null } });
    await replaceKybDocument(profileId, "NID_BACK", checked("first-back"));
    expect((await docOf(profileId, "NID_BACK")).reuploadedAt).toBeNull();
  });

  it("suspended re-upload never reinstates even after every document is re-verified", async () => {
    const { profileId } = await createShop({ status: "SUSPENDED", docStatus: "VERIFIED" });
    await replaceKybDocument(profileId, "NID_FRONT", checked("s-front"));
    const v = await viewKybDocument(A, profileId, "NID_FRONT", META);
    await reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: NOTE, expectedSha256: v.sha256 }, META);
    expect((await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } })).status).toBe("SUSPENDED");
    expect(await errorOf(decideShop(A, profileId, "APPROVE", REASON, null, META))).toEqual({ status: 409, code: "shop_suspended" });
  });
});

describe("document review is bound to a viewed current hash", () => {
  it("review_without_matching_current_hash_view_is_rejected", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    const d = await docOf(profileId, "NID_FRONT");
    // Metadata alone (knowing the hash) is not enough.
    expect(
      await errorOf(reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: NOTE, expectedSha256: d.sha256 }, META)),
    ).toEqual({ status: 409, code: "document_changed" });
    // Another admin's view does not count.
    await viewKybDocument(B, profileId, "NID_FRONT", META);
    expect(
      await errorOf(reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: NOTE, expectedSha256: d.sha256 }, META)),
    ).toEqual({ status: 409, code: "document_changed" });
    expect((await docOf(profileId, "NID_FRONT")).status).toBe("PENDING_REVIEW");
    // After A's own view it is accepted.
    await viewKybDocument(A, profileId, "NID_FRONT", META);
    await expect(
      reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: NOTE, expectedSha256: d.sha256 }, META),
    ).resolves.toEqual({ kind: "NID_FRONT", status: "VERIFIED" });
    const rows = await auditFor(d.id, "DOC_REVIEW");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ adminId: A.adminId, reason: NOTE, requestId: META.requestId });
    expect((rows[0].meta as Record<string, unknown>).sha256).toBe(d.sha256);
  });

  it("a view of the old bytes does not authorize the new bytes", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    await viewKybDocument(A, profileId, "NID_BACK", META);
    const file = checked("swapped-back");
    await replaceKybDocument(profileId, "NID_BACK", file);
    expect(
      await errorOf(reviewKybDocument(A, profileId, "NID_BACK", { decision: "VERIFIED", note: NOTE, expectedSha256: file.sha256 }, META)),
    ).toEqual({ status: 409, code: "document_changed" });
  });

  it("stale expectedSha256 after a concurrent re-upload fails and mutates nothing", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    const v = await viewKybDocument(A, profileId, "TRADE_LICENCE", META);
    await replaceKybDocument(profileId, "TRADE_LICENCE", checked("tl-v2"));
    expect(
      await errorOf(reviewKybDocument(A, profileId, "TRADE_LICENCE", { decision: "VERIFIED", note: NOTE, expectedSha256: v.sha256 }, META)),
    ).toEqual({ status: 409, code: "document_changed" });
    const d = await docOf(profileId, "TRADE_LICENCE");
    expect(d.status).toBe("PENDING_REVIEW");
    expect(await auditFor(d.id, "DOC_REVIEW")).toHaveLength(0);
  });

  it("a second review of a decided document → 409 already_decided", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    const v = await viewKybDocument(A, profileId, "NID_FRONT", META);
    await reviewKybDocument(A, profileId, "NID_FRONT", { decision: "REJECTED", note: "Blurry photo here", expectedSha256: v.sha256 }, META);
    expect(
      await errorOf(reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: NOTE, expectedSha256: v.sha256 }, META)),
    ).toEqual({ status: 409, code: "already_decided" });
  });

  it("DOC_VIEW is recorded with safe metadata and never the bytes", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    const v = await viewKybDocument(A, profileId, "NID_FRONT", META);
    expect(v.data.length).toBeGreaterThan(0);
    const [row] = await auditFor(v.id, "DOC_VIEW");
    expect(row.meta).toEqual({ profileId, documentId: v.id, kind: "NID_FRONT", mimeType: "image/png", sizeBytes: v.sizeBytes, sha256: v.sha256 });
    expect(JSON.stringify(row)).not.toContain(v.data.toString("base64"));
  });

  it("concurrent upload and review serialize: never VERIFIED with bytes nobody viewed", async () => {
    for (let i = 0; i < 6; i++) {
      const { profileId } = await createShop({ status: "PENDING_REVIEW" });
      const v = await viewKybDocument(A, profileId, "NID_FRONT", META);
      const file = checked(`race-${i}`);
      const [review] = await Promise.allSettled([
        reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: NOTE, expectedSha256: v.sha256 }, META),
        replaceKybDocument(profileId, "NID_FRONT", file),
      ]);
      const d = await docOf(profileId, "NID_FRONT");
      // The upload always lands; the final row is the new bytes, pending review.
      expect(d).toMatchObject({ sha256: file.sha256, status: "PENDING_REVIEW" });
      if (review.status === "rejected") {
        expect(review.reason).toMatchObject({ status: 409, code: "document_changed" });
      } else {
        const rows = await auditFor(d.id, "DOC_REVIEW");
        expect((rows[0].meta as Record<string, unknown>).sha256).toBe(v.sha256);
      }
    }
  });
});

describe("final shop decisions", () => {
  it("approval requires all three VERIFIED and this admin's views of every current hash", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    expect(await errorOf(decideShop(A, profileId, "APPROVE", REASON, null, META))).toEqual({ status: 409, code: "documents_not_verified" });
    await viewAndVerifyAll(A, profileId);
    // B never viewed: views cannot be pooled across reviewers.
    expect(await errorOf(decideShop(B, profileId, "APPROVE", REASON, null, META))).toEqual({ status: 409, code: "document_changed" });
    await expect(decideShop(A, profileId, "APPROVE", REASON, "সব কাগজ ঠিক আছে", META)).resolves.toEqual({ status: "APPROVED" });
    const p = await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } });
    expect(p).toMatchObject({ status: "APPROVED", reviewNote: REASON });
    const [row] = await auditFor(profileId, "SHOP_APPROVE");
    const hashes = (row.meta as { hashes: Record<string, string> }).hashes;
    for (const kind of DOCUMENT_KINDS) expect(hashes[kind]).toBe((await docOf(profileId, kind)).sha256);
    expect(row.before).toEqual({ status: "PENDING_REVIEW" });
    expect(row.after).toEqual({ status: "APPROVED" });
    const notes = await prisma.notification.findMany({ where: { profileId } });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: "SHOP_APPROVED" });
    expect(notes[0].bodyBn).toContain("সব কাগজ ঠিক আছে");
  });

  it("approval_rejects_document_replaced_after_review", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    await viewAndVerifyAll(A, profileId);
    await replaceKybDocument(profileId, "NID_BACK", checked("late-swap"));
    expect(await errorOf(decideShop(A, profileId, "APPROVE", REASON, null, META))).toEqual({ status: 409, code: "documents_not_verified" });
    expect((await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } })).status).toBe("PENDING_REVIEW");
  });

  it("concurrent re-upload and approval: approval never records hashes that are no longer current while APPROVED", async () => {
    for (let i = 0; i < 6; i++) {
      const { profileId } = await createShop({ status: "PENDING_REVIEW" });
      await viewAndVerifyAll(A, profileId);
      const before = await docOf(profileId, "NID_FRONT");
      const [approve] = await Promise.allSettled([
        decideShop(A, profileId, "APPROVE", REASON, null, META),
        replaceKybDocument(profileId, "NID_FRONT", checked(`ra-${i}`)),
      ]);
      const p = await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } });
      // Either order ends pending: approve-then-upload drops APPROVED back to review.
      expect(p.status).toBe("PENDING_REVIEW");
      if (approve.status === "fulfilled") {
        const [row] = await auditFor(profileId, "SHOP_APPROVE");
        expect((row.meta as { hashes: Record<string, string> }).hashes.NID_FRONT).toBe(before.sha256);
      } else {
        expect(approve.reason).toMatchObject({ status: 409, code: "documents_not_verified" });
      }
    }
  });

  it("double approve: one wins, the other 409 already_decided, one audit row and one notice", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    await viewAndVerifyAll(A, profileId);
    const results = await Promise.allSettled([
      decideShop(A, profileId, "APPROVE", REASON, null, META),
      decideShop(A, profileId, "APPROVE", REASON, null, META),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409, code: "already_decided" });
    expect(await auditFor(profileId, "SHOP_APPROVE")).toHaveLength(1);
    expect(await prisma.notification.count({ where: { profileId } })).toBe(1);
  });

  it("double reject: one wins, one audit row", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    const results = await Promise.allSettled([
      decideShop(A, profileId, "REJECT", "Licence belongs to a different shop", null, META),
      decideShop(B, profileId, "REJECT", "Licence belongs to a different shop", null, META),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await auditFor(profileId, "SHOP_REJECT")).toHaveLength(1);
    expect((await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } })).status).toBe("REJECTED");
  });

  it("rejected shop re-upload returns it to pending for another review", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    await decideShop(A, profileId, "REJECT", "NID photo is unreadable", null, META);
    await replaceKybDocument(profileId, "NID_FRONT", checked("clearer"));
    expect((await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } })).status).toBe("PENDING_REVIEW");
  });

  it("own_shop is refused even though P0 forbids staff shops", async () => {
    const { profileId, organizationId } = await createShop({ status: "PENDING_REVIEW" });
    const self: AdminContext = { ...A, auth: { ...A.auth, organization: { id: organizationId, name: "x" } } };
    expect(await errorOf(decideShop(self, profileId, "REJECT", REASON, null, META))).toEqual({ status: 403, code: "own_shop" });
  });

  it("missing shop → 404, bad UUID → 404", async () => {
    expect(await errorOf(decideShop(A, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "REJECT", REASON, null, META))).toEqual({ status: 404, code: "not_found" });
    expect(await errorOf(decideShop(A, "nope", "REJECT", REASON, null, META))).toEqual({ status: 404, code: "not_found" });
  });
});

describe("request changes", () => {
  it("requires at least one currently rejected document", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    expect(await errorOf(requestShopChanges(A, profileId, "Please re-upload", null, META))).toEqual({ status: 409, code: "no_rejected_documents" });
  });

  it("lists only the currently rejected kinds", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW", docStatus: { TRADE_LICENCE: "VERIFIED", NID_FRONT: "REJECTED", NID_BACK: "PENDING_REVIEW" } });
    await expect(requestShopChanges(A, profileId, "Front photo is blurry", null, META)).resolves.toEqual({ rejectedKinds: ["NID_FRONT"] });
    const [n] = await prisma.notification.findMany({ where: { profileId } });
    expect(n.kind).toBe("KYB_CHANGES_REQUESTED");
    expect(n.bodyEn).toContain("NID front");
    expect(n.bodyEn).not.toContain("trade licence");
    const [row] = await auditFor(profileId, "KYB_CHANGES_REQUESTED");
    expect((row.meta as { kinds: string[] }).kinds).toEqual(["NID_FRONT"]);
  });
});

describe("legacy approved backlog", () => {
  it("a backlog shop can be rejected; a confirmed shop no longer can (409 shop_changed)", async () => {
    const legacy = await createShop({ status: "APPROVED", docStatus: null });
    await expect(decideShop(A, legacy.profileId, "REJECT", "No documents on file at all", null, META)).resolves.toEqual({ status: "REJECTED" });

    const confirmed = await createShop({ status: "APPROVED", docStatus: "VERIFIED" });
    for (const kind of DOCUMENT_KINDS) await viewKybDocument(A, confirmed.profileId, kind, META);
    await expect(decideShop(A, confirmed.profileId, "CONFIRM_REVIEW", REASON, null, META)).resolves.toEqual({ status: "APPROVED" });
    const [row] = await auditFor(confirmed.profileId, "SHOP_APPROVE");
    expect(row.meta).toMatchObject({ confirmReview: true });
    expect(row.before).toBeTruthy();
    // No status transition pretended, no shop notice sent.
    expect(await prisma.notification.count({ where: { profileId: confirmed.profileId } })).toBe(0);
    expect(await errorOf(decideShop(A, confirmed.profileId, "REJECT", REASON, null, META))).toEqual({ status: 409, code: "shop_changed" });
    expect(await errorOf(decideShop(A, confirmed.profileId, "CONFIRM_REVIEW", REASON, null, META))).toEqual({ status: 409, code: "shop_changed" });
  });

  it("confirm review requires three verified documents viewed by the confirming admin", async () => {
    const missing = await createShop({ status: "APPROVED", docStatus: { TRADE_LICENCE: "VERIFIED", NID_FRONT: "VERIFIED", NID_BACK: null } });
    expect(await errorOf(decideShop(A, missing.profileId, "CONFIRM_REVIEW", REASON, null, META))).toEqual({ status: 409, code: "documents_not_verified" });
    const unviewed = await createShop({ status: "APPROVED", docStatus: "VERIFIED" });
    expect(await errorOf(decideShop(A, unviewed.profileId, "CONFIRM_REVIEW", REASON, null, META))).toEqual({ status: 409, code: "document_changed" });
  });

  it("concurrent confirm and reject on a backlog shop: exactly one wins", async () => {
    const { profileId } = await createShop({ status: "APPROVED", docStatus: "VERIFIED" });
    for (const kind of DOCUMENT_KINDS) await viewKybDocument(A, profileId, kind, META);
    const results = await Promise.allSettled([
      decideShop(A, profileId, "CONFIRM_REVIEW", REASON, null, META),
      decideShop(B, profileId, "REJECT", "Legacy shop, licence expired", null, META),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(lost.reason).toMatchObject({ status: 409, code: "shop_changed" });
  });
});

describe("audit failure rolls everything back", () => {
  const MARK = "FAIL-AUDIT-TRIGGER reason";
  beforeAll(async () => {
    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION test_fail_admin_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.reason = '${MARK}' THEN RAISE EXCEPTION 'injected audit failure'; END IF;
        RETURN NEW;
      END $$;`);
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_admin_audit ON admin_audit_log`);
    await prisma.$executeRawUnsafe(
      `CREATE TRIGGER test_fail_admin_audit BEFORE INSERT ON admin_audit_log FOR EACH ROW EXECUTE FUNCTION test_fail_admin_audit()`,
    );
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_fail_admin_audit ON admin_audit_log`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS test_fail_admin_audit()`);
  });

  it("approval: shop status, notification and audit all roll back", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    await viewAndVerifyAll(A, profileId);
    await expect(decideShop(A, profileId, "APPROVE", MARK, null, META)).rejects.toThrow(/injected audit failure/);
    expect((await prisma.shopProfile.findUniqueOrThrow({ where: { id: profileId } })).status).toBe("PENDING_REVIEW");
    expect(await prisma.notification.count({ where: { profileId } })).toBe(0);
    expect(await auditFor(profileId, "SHOP_APPROVE")).toHaveLength(0);
  });

  it("document review: the document stays pending", async () => {
    const { profileId } = await createShop({ status: "PENDING_REVIEW" });
    const v = await viewKybDocument(A, profileId, "NID_FRONT", META);
    await expect(
      reviewKybDocument(A, profileId, "NID_FRONT", { decision: "VERIFIED", note: MARK, expectedSha256: v.sha256 }, META),
    ).rejects.toThrow(/injected/);
    expect((await docOf(profileId, "NID_FRONT")).status).toBe("PENDING_REVIEW");
  });
});
