// Server-side PII masking for admin read models (design §11). Masking happens
// before serialization; the browser never receives the full value unless the
// audited reveal endpoint returns it.

const DOT = "•";
const digits = (v: string) => v.replace(/\D/g, "");

/** NID: at most the last three digits stay visible. */
export function maskNid(nid: string): string {
  const d = digits(nid);
  if (d.length <= 6) return DOT.repeat(Math.max(d.length, 4));
  return DOT.repeat(d.length - 3) + d.slice(-3);
}

/** MFS wallet number: operator prefix (3) and last two digits. */
export function maskMfs(mfs: string): string {
  const d = digits(mfs);
  if (d.length < 8) return DOT.repeat(Math.max(d.length, 4));
  return d.slice(0, 3) + DOT.repeat(d.length - 5) + d.slice(-2);
}

/** Date of birth: fully masked. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- signature mirrors the other masks; nothing of the value is shown.
export function maskDob(_dob: Date | string): string {
  return `${DOT.repeat(4)}-${DOT.repeat(2)}-${DOT.repeat(2)}`;
}

/** Card: last four only. */
export function maskCard(card: string): string {
  const d = digits(card);
  if (d.length < 8) return `${DOT.repeat(4)} ${DOT.repeat(4)}`;
  return `${DOT.repeat(4)} ${DOT.repeat(4)} ${DOT.repeat(4)} ${d.slice(-4)}`;
}
