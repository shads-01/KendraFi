// Bilingual label: English and Bangla, both always present (judge-facing rule, CLAUDE.md).
export function Bi({ en, bn, className = "" }: { en: string; bn: string; className?: string }) {
  return (
    <span className={className}>
      <span className="block">{en}</span>
      <span className="block font-bn text-[0.92em] text-kf-mute" lang="bn">{bn}</span>
    </span>
  );
}
