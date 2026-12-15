import { DOCUMENT_KINDS, type DocumentKind } from "@/lib/shop-onboarding";

// Input validators for admin routes. Each returns a normalized value or null;
// routes map null to 400 invalid_input. No validator throws on user input.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// C0 controls except \n, DEL, C1 controls, direction marks, line/paragraph separators,
// and bidi embedding/override/isolate characters.
const UNSAFE_RE = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069]/;
const BANGLA_RE = /[\u0980-\u09FF]/;

export function parseUuid(v: unknown): string | null {
  return typeof v === "string" && UUID_RE.test(v) ? v.toLowerCase() : null;
}

/** Trimmed 5–500 character reason/note; control and bidi-override characters rejected. */
export function parseReason(v: unknown, min = 5, max = 500): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.length < min || s.length > max || UNSAFE_RE.test(s)) return null;
  return s;
}

/** Optional shop-facing Bangla text: absent/blank → null; present must be valid Bangla text. */
export function parseOptionalBangla(v: unknown): { ok: true; value: string | null } | { ok: false } {
  if (v === undefined || v === null) return { ok: true, value: null };
  if (typeof v !== "string") return { ok: false };
  if (v.trim() === "") return { ok: true, value: null };
  const s = parseReason(v);
  return s && BANGLA_RE.test(s) ? { ok: true, value: s } : { ok: false };
}

export function parseDocumentKind(v: unknown): DocumentKind | null {
  return typeof v === "string" && (DOCUMENT_KINDS as readonly string[]).includes(v) ? (v as DocumentKind) : null;
}

export function parseDecision(v: unknown): "VERIFIED" | "REJECTED" | null {
  return v === "VERIFIED" || v === "REJECTED" ? v : null;
}

export function parseSha256(v: unknown): string | null {
  return typeof v === "string" && /^[0-9a-f]{64}$/i.test(v) ? v.toLowerCase() : null;
}

export type Cursor = { createdAt: Date; id: string };

/** Opaque keyset cursor over (created_at DESC, id DESC). */
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: createdAt.toISOString(), id })).toString("base64url");
}

export function parseCursor(v: unknown): Cursor | null {
  if (typeof v !== "string" || v.length === 0 || v.length > 200 || !/^[A-Za-z0-9_-]+$/.test(v)) return null;
  try {
    const raw = JSON.parse(Buffer.from(v, "base64url").toString("utf8")) as { t?: unknown; id?: unknown };
    const id = parseUuid(raw?.id);
    if (!id || typeof raw.t !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(raw.t)) return null;
    const createdAt = new Date(raw.t);
    return Number.isNaN(createdAt.getTime()) ? null : { createdAt, id };
  } catch {
    return null;
  }
}
