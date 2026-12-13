import { mfsMove } from "../mfs";

// POST /api/wallet/topup — add money from bKash/Nagad/Rocket/Upay (simulated, test ledger).
export const POST = mfsMove("TOPUP");
