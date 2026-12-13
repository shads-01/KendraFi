import { mfsMove } from "../mfs";

// POST /api/wallet/cashout — send wallet money to a bKash/Nagad/Rocket/Upay number (simulated, test ledger).
export const POST = mfsMove("CASHOUT");
