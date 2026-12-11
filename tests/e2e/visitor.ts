// Each unmocked test arrives as its own visitor: FastAPI rate-limits per visitor IP (execute: 10/min), which the BFF
// forwards from x-forwarded-for. Without this every test shares one bucket and later tests see real 429s.
import type { Page } from "@playwright/test";

let visitors = 0;
export const asNewVisitor = (page: Page) =>
  page.setExtraHTTPHeaders({ "x-forwarded-for": `198.51.100.${(visitors++ % 254) + 1}` });
