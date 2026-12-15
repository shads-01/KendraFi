import { describe, expect, it } from "vitest";
import { NOTICES } from "@/lib/admin/notices";

const BN = /[ঀ-৿]/;

describe("bilingual admin notices", () => {
  const all = [
    NOTICES.SHOP_APPROVED("All three documents check out."),
    NOTICES.SHOP_REJECTED("The trade licence belongs to another shop."),
    NOTICES.KYB_CHANGES_REQUESTED("Please upload clearer photos.", null, ["NID_FRONT", "NID_BACK"]),
    NOTICES.SHOP_SUSPENDED("Repeated mismatched invoices."),
    NOTICES.SHOP_REINSTATED("Documents re-verified."),
  ];

  it("every notice fills all four EN/BN fields and a kind", () => {
    for (const n of all) {
      expect(n.kind).toMatch(/^[A-Z_]+$/);
      for (const f of ["titleEn", "titleBn", "bodyEn", "bodyBn"] as const) expect(n[f].trim().length).toBeGreaterThan(0);
      expect(n.titleBn).toMatch(BN);
      expect(n.bodyBn).toMatch(BN);
    }
  });

  it("kinds are distinct", () => {
    expect(new Set(all.map((n) => n.kind)).size).toBe(all.length);
  });

  it("the English reason appears in bodyEn; the optional Bangla text appears in bodyBn", () => {
    const n = NOTICES.SHOP_REJECTED("Blurry licence photo.", "লাইসেন্সের ছবি অস্পষ্ট।");
    expect(n.bodyEn).toContain("Blurry licence photo.");
    expect(n.bodyBn).toContain("লাইসেন্সের ছবি অস্পষ্ট।");
  });

  it("without Bangla text the Bangla body is complete generic copy, not the English reason", () => {
    const n = NOTICES.SHOP_SUSPENDED("Fraud investigation.");
    expect(n.bodyBn).not.toContain("Fraud investigation.");
    expect(n.bodyBn).toMatch(BN);
  });

  it("changes-requested lists exactly the given kinds in both languages", () => {
    const n = NOTICES.KYB_CHANGES_REQUESTED("Re-upload please.", null, ["TRADE_LICENCE"]);
    expect(n.bodyEn).toContain("trade licence");
    expect(n.bodyEn).not.toMatch(/NID/);
    expect(n.bodyBn).toContain("ট্রেড লাইসেন্স");
  });

  it("templates add no HTML and pass reasons through as plain text", () => {
    const evil = '<img src=x onerror="alert(1)"> bad';
    const n = NOTICES.SHOP_REJECTED(evil);
    expect(n.bodyEn).toContain(evil);
    for (const tpl of all) {
      for (const f of ["titleEn", "titleBn", "bodyEn", "bodyBn"] as const) expect(tpl[f]).not.toMatch(/<[a-z/]/i);
    }
  });

  it("a reason without a full stop never runs into the next sentence", () => {
    expect(NOTICES.SHOP_REJECTED("Blurry photo").bodyEn).toContain("Reason: Blurry photo. Upload");
  });

  it("changes-requested refuses an empty kinds list", () => {
    expect(() => NOTICES.KYB_CHANGES_REQUESTED("Re-upload please.", null, [])).toThrow();
  });

  it("suspension copy tells the shop repayments continue", () => {
    const n = NOTICES.SHOP_SUSPENDED("x".repeat(10));
    expect(n.bodyEn.toLowerCase()).toContain("repay");
  });
});
