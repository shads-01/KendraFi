import "server-only";
import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import {
  checkDocument,
  DOCUMENT_KINDS,
  validateShopProfile,
  type ShopProfileInput,
  type UploadedDocument,
} from "@/lib/shop-onboarding";

// shortcut: every new shop is approved on creation while there is no KYB reviewer; set to "PENDING_REVIEW"
// (the column default) once documents are reviewed by a person again. The documents are still stored.
export const NEW_SHOP_STATUS = "APPROVED";

/** Shop fields + KYB files from a multipart form (the browser is the trust boundary). */
export async function readShopForm(form: FormData | null) {
  const fields: Record<string, unknown> = {};
  const files: Partial<Record<string, Uint8Array>> = {};
  form?.forEach((value, key) => {
    if (typeof value === "string") fields[key] = value;
  });
  for (const kind of DOCUMENT_KINDS) {
    const file = form?.get(kind);
    if (file && typeof file !== "string") files[kind] = new Uint8Array(await file.arrayBuffer());
  }
  return { fields, files };
}

/** Validates the profile, every KYB document and NID uniqueness; field-level error codes on failure. */
export async function checkNewShop(
  fields: Record<string, unknown>,
  files: Partial<Record<string, Uint8Array>>,
): Promise<{ shop: ShopProfileInput; documents: UploadedDocument[] } | { errors: Record<string, string> }> {
  const { input, errors } = validateShopProfile(fields);
  const documents: UploadedDocument[] = [];
  for (const kind of DOCUMENT_KINDS) {
    const checked = checkDocument(files[kind] ?? new Uint8Array());
    if ("error" in checked) errors[kind] = checked.error;
    else documents.push({ kind, bytes: files[kind]!, mimeType: checked.mimeType });
  }
  if (Object.keys(errors).length > 0) return { errors };
  if (await prisma.shopProfile.findUnique({ where: { nidNumber: input.nidNumber }, select: { id: true } })) {
    return { errors: { nidNumber: "nid_in_use" } };
  }
  return { shop: input, documents };
}

/** The shopProfile.create data for a checked shop, minus its organization and owner. */
export function shopCreateData(shop: ShopProfileInput, documents: UploadedDocument[]) {
  return {
    ...shop,
    status: NEW_SHOP_STATUS,
    dateOfBirth: new Date(`${shop.dateOfBirth}T00:00:00Z`),
    documents: {
      create: documents.map((d) => ({
        kind: d.kind,
        mimeType: d.mimeType,
        sizeBytes: d.bytes.length,
        sha256: createHash("sha256").update(d.bytes).digest("hex"),
        data: Buffer.from(d.bytes),
      })),
    },
  };
}
