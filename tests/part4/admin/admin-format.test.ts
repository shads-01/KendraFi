import { describe, expect, it } from "vitest";
import { formatDhakaDateTime, taka, takaDecimal } from "@/lib/format";
import { maskCard, maskDob, maskMfs, maskNid } from "@/lib/admin/mask";
import {
  encodeCursor,
  parseCursor,
  parseDecision,
  parseDocumentKind,
  parseOptionalBangla,
  parseReason,
  parseSha256,
  parseUuid,
} from "@/lib/admin/validate";

describe("takaDecimal — exact decimal strings, never via Number", () => {
  it("preserves 0.00 and exact cents", () => {
    expect(takaDecimal("0.00", "en")).toBe("৳0.00");
    expect(takaDecimal("0", "en")).toBe("৳0.00");
    expect(takaDecimal("45462.33", "en")).toBe("৳45,462.33");
    expect(takaDecimal("0.10", "en")).toBe("৳0.10");
    expect(takaDecimal("7.5", "en")).toBe("৳7.50");
  });

  it("uses Bangladesh lakh/crore grouping", () => {
    expect(takaDecimal("90462.33", "en")).toBe("৳90,462.33");
    expect(takaDecimal("1234567.89", "en")).toBe("৳12,34,567.89");
    expect(takaDecimal("123456789.01", "en")).toBe("৳12,34,56,789.01");
    expect(takaDecimal("999", "en")).toBe("৳999.00");
    expect(takaDecimal("1000", "en")).toBe("৳1,000.00");
  });

  it("renders Bangla digits", () => {
    expect(takaDecimal("1234567.89", "bn")).toBe("৳১২,৩৪,৫৬৭.৮৯");
    expect(takaDecimal("0.00", "bn")).toBe("৳০.০০");
  });

  it("keeps precision beyond IEEE-754 doubles (proves no Number round-trip)", () => {
    expect(takaDecimal("90071992547409931.07", "en")).toBe("৳90,07,19,92,54,74,09,931.07");
  });

  it("handles negatives and a decimals override", () => {
    expect(takaDecimal("-1500.50", "en")).toBe("-৳1,500.50");
    expect(takaDecimal("1500", "en", 0)).toBe("৳1,500");
  });

  it("refuses to silently round extra precision or garbage", () => {
    expect(() => takaDecimal("1.005", "en")).toThrow();
    expect(takaDecimal("1.500", "en")).toBe("৳1.50");
    for (const bad of ["", "abc", "1e5", "1,000.00", "NaN", "Infinity", " 1.00", "1.", ".5"]) {
      expect(() => takaDecimal(bad, "en"), bad).toThrow();
    }
  });

  it("leaves the existing taka() formatter untouched", () => {
    expect(taka(45462, "en")).toBe("৳45,462");
  });
});

describe("formatDhakaDateTime", () => {
  it("formats in Asia/Dhaka (UTC+6) regardless of process timezone", () => {
    const out = formatDhakaDateTime("2026-12-15T18:30:00.000Z", "en");
    // 18:30 UTC is 00:30 the next day in Dhaka.
    expect(out).toContain("16");
    expect(out).toMatch(/00:30|12:30/);
    expect(out).toContain("Dec");
    expect(formatDhakaDateTime(new Date("2026-12-15T18:30:00.000Z"), "en")).toBe(out);
  });

  it("renders Bangla digits for bn", () => {
    const out = formatDhakaDateTime("2026-12-15T18:30:00.000Z", "bn");
    expect(out).toMatch(/[০-৯]/);
    expect(out).not.toMatch(/[0-9]/);
  });

  it("rejects strings without an explicit offset (host-timezone dependent)", () => {
    expect(() => formatDhakaDateTime("2026-12-15T10:00:00", "en")).toThrow();
    expect(formatDhakaDateTime("2026-12-15T16:30:00+06:00", "en")).toBe(formatDhakaDateTime("2026-12-15T10:30:00Z", "en"));
  });

  it("rejects an invalid date", () => {
    expect(() => formatDhakaDateTime("not a date", "en")).toThrow();
  });

  it("rejects direction marks and line separators in reasons", () => {
    expect(parseReason(`bad${String.fromCharCode(0x200f)}reason`)).toBeNull();
    expect(parseReason(`bad${String.fromCharCode(0x2028)}reason`)).toBeNull();
    expect(parseReason(`bad${String.fromCharCode(0x061c)}reason`)).toBeNull();
  });
});

describe("PII masks", () => {
  const NID = "1990123456789";
  const MFS = "01712345678";

  it("NID never contains the full number and keeps at most the last 3 digits", () => {
    const m = maskNid(NID);
    expect(m).not.toContain(NID);
    expect(m.replace(/[^0-9]/g, "")).toBe("789");
    expect(maskNid("123")).not.toContain("123");
  });

  it("MFS shows only the operator prefix and last two digits", () => {
    const m = maskMfs(MFS);
    expect(m).not.toContain(MFS);
    expect(m.startsWith("017")).toBe(true);
    expect(m.endsWith("78")).toBe(true);
    expect(m.replace(/[^0-9]/g, "")).toBe("01778");
  });

  it("DOB is fully masked", () => {
    expect(maskDob(new Date("1985-07-04T00:00:00Z"))).not.toMatch(/1985|07|04/);
    expect(maskDob("1985-07-04")).not.toMatch(/[0-9]/);
  });

  it("card shows the last four only", () => {
    const m = maskCard("4111111111111234");
    expect(m.replace(/[^0-9]/g, "")).toBe("1234");
    expect(maskCard("12")).not.toMatch(/[0-9]/);
  });
});

describe("validators", () => {
  it("parseReason trims and enforces 5–500 characters", () => {
    expect(parseReason("  looks good  ")).toBe("looks good");
    expect(parseReason("abcd")).toBeNull();
    expect(parseReason("     abcd     ")).toBeNull();
    expect(parseReason("a".repeat(500))).toHaveLength(500);
    expect(parseReason("a".repeat(501))).toBeNull();
    expect(parseReason(42)).toBeNull();
    expect(parseReason(undefined)).toBeNull();
  });

  it("parseReason rejects control and bidi-override characters but allows newlines", () => {
    expect(parseReason("bad\u0000reason")).toBeNull();
    expect(parseReason("bad\u0007reason")).toBeNull();
    expect(parseReason("bad‮reason")).toBeNull();
    expect(parseReason("bad⁦reason")).toBeNull();
    expect(parseReason("line one\nline two")).toBe("line one\nline two");
  });

  it("parseOptionalBangla is null when absent and validated when present", () => {
    expect(parseOptionalBangla(undefined)).toEqual({ ok: true, value: null });
    expect(parseOptionalBangla("")).toEqual({ ok: true, value: null });
    expect(parseOptionalBangla("   ")).toEqual({ ok: true, value: null });
    expect(parseOptionalBangla("আপনার কাগজ ঠিক আছে")).toEqual({ ok: true, value: "আপনার কাগজ ঠিক আছে" });
    expect(parseOptionalBangla("only english text")).toEqual({ ok: false });
    expect(parseOptionalBangla("কা")).toEqual({ ok: false });
    expect(parseOptionalBangla(7)).toEqual({ ok: false });
  });

  it("parseUuid accepts canonical UUIDs only and lowercases", () => {
    expect(parseUuid("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA")).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    for (const bad of ["", "x", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa", "'; DROP TABLE", null, 1]) {
      expect(parseUuid(bad)).toBeNull();
    }
  });

  it("parseDocumentKind / parseDecision / parseSha256", () => {
    expect(parseDocumentKind("NID_FRONT")).toBe("NID_FRONT");
    expect(parseDocumentKind("nid_front")).toBeNull();
    expect(parseDocumentKind("PASSPORT")).toBeNull();
    expect(parseDecision("VERIFIED")).toBe("VERIFIED");
    expect(parseDecision("REJECTED")).toBe("REJECTED");
    expect(parseDecision("APPROVED")).toBeNull();
    expect(parseSha256("a".repeat(64))).toBe("a".repeat(64));
    expect(parseSha256("A".repeat(64))).toBe("a".repeat(64));
    expect(parseSha256("g".repeat(64))).toBeNull();
    expect(parseSha256("a".repeat(63))).toBeNull();
  });

  it("cursors round-trip and reject tampering", () => {
    const at = new Date("2026-12-15T10:00:00.123Z");
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const c = encodeCursor(at, id);
    expect(parseCursor(c)).toEqual({ createdAt: at, id });
    expect(parseCursor("not-a-cursor")).toBeNull();
    expect(parseCursor(Buffer.from(JSON.stringify({ t: "x", id })).toString("base64url"))).toBeNull();
    expect(parseCursor(Buffer.from(JSON.stringify({ t: at.toISOString(), id: "1" })).toString("base64url"))).toBeNull();
    expect(parseCursor("a".repeat(500))).toBeNull();
    expect(parseCursor(5)).toBeNull();
  });
});
