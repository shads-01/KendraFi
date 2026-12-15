import { Bi } from "@/components/admin/Bi";

export type HealthView = { ok: boolean; ms: number | null; error?: string | null; notInstrumented?: boolean };

const REASON: Record<string, { en: string; bn: string }> = {
  hmac_mismatch: { en: "Signing secret mismatch", bn: "সাইনিং গোপন কী মেলেনি" },
  unreachable: { en: "Engine unreachable", bn: "ইঞ্জিন পৌঁছানো যায়নি" },
  engine_error: { en: "Engine returned an error", bn: "ইঞ্জিন ত্রুটি দিয়েছে" },
};

export function HealthCard({ en, bn, health }: { en: string; bn: string; health: HealthView }) {
  const reason = health.error ? REASON[health.error] : null;
  return (
    <div className="rounded-kf-card border border-kf-line bg-kf-surface p-4">
      <Bi en={en} bn={bn} className="text-sm font-medium text-kf-ink" />
      {health.notInstrumented ? (
        <p className="mt-2 text-sm text-kf-mute">
          <Bi en="Not instrumented in P0" bn="P0-তে পর্যবেক্ষণ নেই" />
        </p>
      ) : (
        <p className={`mt-2 text-sm ${health.ok ? "text-kf-good" : "text-kf-act"}`}>
          {health.ok ? (
            <Bi en={`OK${health.ms !== null ? ` · ${health.ms} ms` : ""}`} bn={`ঠিক আছে${health.ms !== null ? ` · ${health.ms} ms` : ""}`} />
          ) : reason ? (
            <Bi en={reason.en} bn={reason.bn} />
          ) : (
            <Bi en="Unavailable" bn="অনুপলব্ধ" />
          )}
        </p>
      )}
    </div>
  );
}
