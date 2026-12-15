import "server-only";
import type { Prisma } from "@prisma/client";

// Shop inbox writer, moved unchanged from kendra-groups.ts so admin actions can
// share it (admin P0, Task 4). Rows carry the bilingual EN/BN fields.
type Tx = Prisma.TransactionClient;

export type Note = { profileId: string; kind: string; titleEn: string; titleBn: string; bodyEn: string; bodyBn: string; loanRequestId?: string | null };
export const notify = (tx: Tx, rows: Note[]) => (rows.length ? tx.notification.createMany({ data: rows }) : Promise.resolve({ count: 0 }));
