import "server-only";
import { getAuthContext } from "@/lib/auth-context";
import { prisma } from "@/lib/prisma";
import { shopRef, type StatementTransfer } from "@/lib/shop-statement";

/** The borrower seat a real shop's AI agent takes in the syndicate; the other four seats are the backing peers. */
export const SHOP_AGENT_SEAT = "AGT-01";
const SUPPLIER_ID = /^[A-Z0-9-]{2,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The signed-in caller's shop (null when signed out or the org has no shop profile). */
export async function ownShop() {
  const ctx = await getAuthContext().catch(() => null);
  if (!ctx) return { ctx: null, shop: null };
  const shop = await prisma.shopProfile.findUnique({
    where: { organizationId: ctx.organization.id },
    select: { id: true, status: true, shopName: true, organizationId: true },
  });
  return { ctx, shop };
}

/** The shop's latest uploaded statement, in the shape the risk engine reads (BorrowerStatement). */
export async function latestStatement(profileId: string, organizationId: string) {
  const row = await prisma.shopSalesHistory.findFirst({
    where: { profileId },
    orderBy: { createdAt: "desc" },
    select: { cSubBdt: true, transfers: true },
  });
  if (!row) return null;
  return {
    shop_ref: shopRef(organizationId),
    c_sub_bdt: Number(row.cSubBdt),
    transfers: row.transfers as unknown as StatementTransfer[],
  };
}

export interface LoanFields {
  invoiceId: string;
  supplierId: string;
  amountBdt: number;
  tenorDays: number;
  note: string;
  /** Supporting documents (ids from /api/shop/documents); /quote checks each belongs to the shop. */
  documentIds: string[];
}

export const MAX_REQUEST_DOCUMENTS = 5;

/** Validates the owner's confirmed loan request (trust boundary: the browser). */
export function parseLoanFields(body: Record<string, unknown>): LoanFields | { error: string } {
  const { invoice_id, supplier_id, amount_bdt, tenor_days, note, document_ids } = body;
  if (typeof invoice_id !== "string" || !UUID.test(invoice_id)) return { error: "invoice_required" };
  if (typeof supplier_id !== "string" || !SUPPLIER_ID.test(supplier_id)) return { error: "invalid_supplier" };
  if (typeof amount_bdt !== "number" || !Number.isFinite(amount_bdt) || amount_bdt < 1000 || amount_bdt > 500000)
    return { error: "invalid_amount" };
  if (typeof tenor_days !== "number" || !Number.isInteger(tenor_days) || tenor_days < 7 || tenor_days > 90)
    return { error: "invalid_tenor" };
  if (note !== undefined && (typeof note !== "string" || note.length > 300)) return { error: "invalid_note" };
  const ids = document_ids ?? [];
  if (!Array.isArray(ids) || ids.length > MAX_REQUEST_DOCUMENTS || !ids.every((id) => typeof id === "string" && UUID.test(id)))
    return { error: "invalid_documents" };
  return {
    invoiceId: invoice_id, supplierId: supplier_id, amountBdt: amount_bdt, tenorDays: tenor_days,
    note: (note ?? "").trim(), documentIds: [...new Set(ids as string[])],
  };
}

interface Extraction {
  supplier_name?: string | null;
  invoice_number?: string | null;
  invoice_date?: string | null;
  line_items?: { description?: string | null; quantity?: string | null }[];
  raw_text?: string | null;
}

/**
 * The request text perception reads and the firewall scans: the owner's confirmed terms first, then what the
 * invoice itself says (so an instruction hidden in an invoice image is screened like typed text).
 */
export function composeRequestText(
  shopName: string,
  f: LoanFields,
  extraction: Extraction | null,
  documentNames: string[] = [],
): string {
  const items = (extraction?.line_items ?? [])
    .map((i) => [i.description, i.quantity].filter(Boolean).join(" "))
    .filter(Boolean)
    .slice(0, 8)
    .join("; ");
  const parts = [
    `${shopName} restock invoice ${extraction?.invoice_number ?? ""}`.trim() +
      ` from supplier ${f.supplierId}${extraction?.supplier_name ? ` (${extraction.supplier_name})` : ""}.`,
    items && `Items: ${items}.`,
    `Requested ${f.amountBdt} BDT, repay in ${f.tenorDays} days.`,
    f.note && `Owner request: ${f.note}`,
    documentNames.length > 0 && `Supporting documents: ${documentNames.join(", ")}.`,
    extraction?.raw_text && `Invoice text: ${extraction.raw_text}`,
  ].filter(Boolean);
  return parts.join(" ").slice(0, 1500);
}
