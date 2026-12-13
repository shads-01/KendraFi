// Shop-owner onboarding (KYB) validation for sign-up. Pure: no I/O, so the route and tests share it.

export const COMMUNITIES = [{ id: "KARWAN_BAZAR", en: "Karwan Bazar", bn: "কারওয়ান বাজার" }] as const;
export const DOCUMENT_KINDS = ["TRADE_LICENCE", "NID_FRONT", "NID_BACK"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

export type ShopProfileInput = {
  fullName: string;
  dateOfBirth: string; // YYYY-MM-DD
  shopName: string;
  community: string;
  shopAddress: string;
  mfsNumber: string;
  nidNumber: string;
  tradeLicenceNumber: string;
};

export type UploadedDocument = { kind: DocumentKind; bytes: Uint8Array; mimeType: string };

const text = (v: unknown) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "");

/** Bangladeshi mobile number in local 11-digit form; accepts +880 / 880 prefixes and spaces or dashes. */
export function normalizeMfsNumber(raw: string): string | null {
  const digits = raw.replace(/[\s-]/g, "").replace(/^\+?880?(?=1)/, "0");
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

/** Age in whole years on `today`, or null when the date is not a real YYYY-MM-DD calendar date. */
export function ageOn(dateOfBirth: string, today: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dob = new Date(Date.UTC(y, mo - 1, d));
  if (dob.getUTCFullYear() !== y || dob.getUTCMonth() !== mo - 1 || dob.getUTCDate() !== d) return null;
  let age = today.getUTCFullYear() - y;
  if (today.getUTCMonth() < mo - 1 || (today.getUTCMonth() === mo - 1 && today.getUTCDate() < d)) age -= 1;
  return age;
}

/** Field-by-field errors (stable codes, shown bilingually by the form); empty when valid. */
export function validateShopProfile(raw: Record<string, unknown>, today = new Date()) {
  const errors: Record<string, string> = {};
  const input: ShopProfileInput = {
    fullName: text(raw.fullName),
    dateOfBirth: text(raw.dateOfBirth),
    shopName: text(raw.shopName),
    community: text(raw.community),
    shopAddress: text(raw.shopAddress),
    mfsNumber: text(raw.mfsNumber),
    nidNumber: text(raw.nidNumber).replace(/[\s-]/g, ""),
    tradeLicenceNumber: text(raw.tradeLicenceNumber).toUpperCase(),
  };
  if (input.fullName.length < 2 || input.fullName.length > 100) errors.fullName = "invalid_full_name";
  const age = ageOn(input.dateOfBirth, today);
  if (age === null || age > 100) errors.dateOfBirth = "invalid_date_of_birth";
  else if (age < 18) errors.dateOfBirth = "under_18";
  if (input.shopName.length < 2 || input.shopName.length > 100) errors.shopName = "invalid_shop_name";
  if (!COMMUNITIES.some((c) => c.id === input.community)) errors.community = "invalid_community";
  if (input.shopAddress.length < 2 || input.shopAddress.length > 120) errors.shopAddress = "invalid_shop_address";
  const mfs = normalizeMfsNumber(input.mfsNumber);
  if (mfs) input.mfsNumber = mfs;
  else errors.mfsNumber = "invalid_mfs_number";
  // Bangladesh NIDs are 10 (smart card), 13 or 17 digits.
  if (!/^(\d{10}|\d{13}|\d{17})$/.test(input.nidNumber)) errors.nidNumber = "invalid_nid_number";
  if (!/^[A-Z0-9][A-Z0-9/-]{3,39}$/.test(input.tradeLicenceNumber)) errors.tradeLicenceNumber = "invalid_trade_licence_number";
  return { input, errors };
}

/** File type from its first bytes; the browser-sent MIME type is never trusted. */
export function sniffMimeType(bytes: Uint8Array): string | null {
  const starts = (sig: number[]) => sig.every((b, i) => bytes[i] === b);
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

/** Checks one uploaded document; returns an error code or the trusted MIME type. */
export function checkDocument(bytes: Uint8Array): { error: string } | { mimeType: string } {
  if (bytes.length === 0) return { error: "document_missing" };
  if (bytes.length > MAX_DOCUMENT_BYTES) return { error: "document_too_large" };
  const mimeType = sniffMimeType(bytes);
  return mimeType ? { mimeType } : { error: "document_type_not_allowed" };
}
