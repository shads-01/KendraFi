"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { sanitizeRedirect } from "@/lib/next-redirect";
import { SigningMark } from "@/components/SigningMark";
import { COMMUNITIES, MAX_DOCUMENT_BYTES } from "@/lib/shop-onboarding";

const INPUT =
  "w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]";

// Server error codes (src/lib/shop-onboarding.ts) shown in English + Bangla.
const FIELD_MESSAGES: Record<string, string> = {
  invalid_full_name: "Enter your full name · পুরো নাম লিখুন",
  invalid_date_of_birth: "Enter a valid date of birth · সঠিক জন্মতারিখ দিন",
  under_18: "You must be 18 or older · বয়স কমপক্ষে ১৮ হতে হবে",
  invalid_shop_name: "Enter your shop name · দোকানের নাম লিখুন",
  invalid_community: "Choose your community · কমিউনিটি বেছে নিন",
  invalid_shop_address: "Enter the shop address or stall number · দোকানের ঠিকানা/স্টল নম্বর দিন",
  invalid_mfs_number: "Enter an 11-digit mobile number, e.g. 01712345678 · ১১ অঙ্কের মোবাইল নম্বর দিন",
  invalid_nid_number: "NID must be 10, 13 or 17 digits · এনআইডি ১০, ১৩ বা ১৭ অঙ্কের",
  nid_in_use: "This NID is already registered · এই এনআইডি দিয়ে আগেই নিবন্ধন হয়েছে",
  invalid_trade_licence_number: "Enter the trade licence number · ট্রেড লাইসেন্স নম্বর দিন",
  document_missing: "Upload this document · ডকুমেন্টটি আপলোড করুন",
  document_too_large: "File must be 5 MB or smaller · ফাইল ৫ এমবি-র বেশি নয়",
  document_type_not_allowed: "Use a JPG, PNG or PDF file · JPG, PNG বা PDF দিন",
};

const DOCUMENTS = [
  { kind: "TRADE_LICENCE", label: "Shop registration certificate (trade licence)", bn: "দোকানের নিবন্ধন সনদ (ট্রেড লাইসেন্স)" },
  { kind: "NID_FRONT", label: "Owner NID card — front", bn: "মালিকের এনআইডি — সামনের দিক" },
  { kind: "NID_BACK", label: "Owner NID card — back", bn: "মালিকের এনআইডি — পেছনের দিক" },
] as const;

const PROFILE_FIELDS = [
  { name: "fullName", label: "Full name", bn: "পুরো নাম", type: "text", autoComplete: "name" },
  { name: "dateOfBirth", label: "Date of birth", bn: "জন্মতারিখ", type: "date", autoComplete: "bday" },
  { name: "mfsNumber", label: "Mobile / MFS number (bKash, Nagad, Rocket)", bn: "মোবাইল / এমএফএস নম্বর", type: "tel", autoComplete: "tel" },
  { name: "nidNumber", label: "NID number", bn: "এনআইডি নম্বর", type: "text", autoComplete: "off" },
] as const;

const SHOP_FIELDS = [
  { name: "shopName", label: "Shop name", bn: "দোকানের নাম", type: "text", autoComplete: "organization" },
  { name: "shopAddress", label: "Shop address / stall no.", bn: "দোকানের ঠিকানা / স্টল নম্বর", type: "text", autoComplete: "street-address" },
  { name: "tradeLicenceNumber", label: "Trade licence number", bn: "ট্রেড লাইসেন্স নম্বর", type: "text", autoComplete: "off" },
] as const;

function FieldError({ code }: { code?: string }) {
  if (!code) return null;
  return (
    <p role="alert" className="mt-1 text-xs font-semibold text-[var(--kf-accent-ink)]">
      {FIELD_MESSAGES[code] ?? code}
    </p>
  );
}

function Field({
  name, label, bn, type, autoComplete, error,
}: { name: string; label: string; bn: string; type: string; autoComplete: string; error?: string }) {
  return (
    <div>
      <label htmlFor={name} className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
        {label} <span className="font-normal">· {bn}</span>
      </label>
      <input id={name} name={name} type={type} required autoComplete={autoComplete} aria-invalid={Boolean(error)} className={INPUT} />
      <FieldError code={error} />
    </div>
  );
}

function Section({ title, bn, children }: { title: string; bn: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3 rounded-[12px] border border-[var(--kf-line)] p-3">
      <legend className="px-1 text-sm font-extrabold text-[var(--kf-ink)]">
        {title} <span className="font-semibold text-[var(--kf-mute)]">· {bn}</span>
      </legend>
      {children}
    </fieldset>
  );
}

export default function SignupPage() {
  const router = useRouter();
  const [next, setNext] = useState("/");
  const [invited, setInvited] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  // Signed in already, but the account has no shop (made before shop onboarding): register only the shop.
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setNext(sanitizeRedirect(params.get("next"), window.location.origin));
    setInvited(Boolean(params.get("invite_token")));
    fetch("/api/shop/profile", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => setCompleting(Boolean(body) && body.shop === null))
      .catch(() => undefined);
  }, []);

  async function handleSignup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      // Invited members join an existing shop (JSON); new owners send the shop profile and documents.
      const form = new FormData(e.currentTarget);
      const res = completing
        ? await fetch("/api/shop/profile", { method: "POST", body: form })
        : invited
        ? await fetch("/api/auth/signup", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password }),
          })
        : await fetch("/api/auth/signup", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.fields) {
          setFieldErrors(data.fields);
          setError("Please fix the highlighted fields · চিহ্নিত ঘরগুলো ঠিক করুন");
        } else {
          setError(
            data.error === "forbidden"
              ? "Only the account owner can register the shop · শুধু মালিক দোকান নিবন্ধন করতে পারেন"
              : data.error === "email_taken"
                ? "This email already has an account. Log in, then use “Add your shop”. · এই ইমেইলে আগেই অ্যাকাউন্ট আছে। লগ ইন করে “দোকান যোগ করুন” দিন।"
              : data.error === "shop_exists"
                ? "This account already has a shop · এই অ্যাকাউন্টে আগেই দোকান আছে"
                : data.error || "Signup failed",
          );
        }
        return;
      }
      if (completing || data.has_session) {
        router.push(next);
      } else {
        // Only while the Supabase project still asks for email confirmation (no session yet).
        router.push("/login");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-[var(--kf-bg)] text-[var(--kf-ink)] px-4 py-10">
      <article className={`kf-loan w-full ${invited ? "max-w-sm" : "max-w-xl"}`}>
        <div className="flex items-center gap-3 pb-1">
          <SigningMark variant="seal" signed={4} size={42} label="KendraFi seal mark" />
          <div>
            <h1 className="text-xl font-extrabold font-display text-[var(--kf-ink)]">
              {completing ? "Register your shop · দোকান নিবন্ধন" : "Create your KendraFi account"}
            </h1>
            <p className="text-xs text-[var(--kf-mute)]">
              {completing
                ? "Your account has no shop yet. Add it to request money. · টাকার অনুরোধ করতে দোকান যোগ করুন"
                : invited
                ? "Join your team's shop with the invited email."
                : "Register your shop to borrow with your neighbours' backing. · দোকান নিবন্ধন করুন"}
            </p>
          </div>
        </div>

        {invited && (
          <p className="rounded-lg border border-[var(--kf-good)] bg-[var(--status-valid-bg)] px-3 py-2 text-xs font-semibold text-[var(--kf-good)]">
            You were invited to a team — sign up with the invited email to join.
          </p>
        )}

        <form onSubmit={handleSignup} className="space-y-4 mt-2 pb-4">
          {!completing && (<>
          <div>
            <label htmlFor="email" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              Email <span className="font-normal">· ইমেইল</span>
            </label>
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
            />
          </div>
          <div>
            <label htmlFor="password" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
              Password <span className="font-normal opacity-75">(min 8 characters · কমপক্ষে ৮ অক্ষর)</span>
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full min-h-[44px] rounded-[10px] border border-[var(--kf-line)] bg-[var(--kf-surface-2)] px-3 py-2 text-sm text-[var(--kf-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--kf-peer)]"
            />
          </div>
          </>)}
          {!invited && (
            <>
              <Section title="Owner" bn="মালিক">
                {PROFILE_FIELDS.map((f) => (
                  <Field key={f.name} {...f} error={fieldErrors[f.name]} />
                ))}
              </Section>
              <Section title="Shop" bn="দোকান">
                {SHOP_FIELDS.slice(0, 1).map((f) => (
                  <Field key={f.name} {...f} error={fieldErrors[f.name]} />
                ))}
                <div>
                  <label htmlFor="community" className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
                    Community <span className="font-normal">· কমিউনিটি</span>
                  </label>
                  <select id="community" name="community" required defaultValue="" className={INPUT}>
                    <option value="" disabled>
                      Select a community · কমিউনিটি বেছে নিন
                    </option>
                    {COMMUNITIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.en} · {c.bn}
                      </option>
                    ))}
                  </select>
                  <FieldError code={fieldErrors.community} />
                </div>
                {SHOP_FIELDS.slice(1).map((f) => (
                  <Field key={f.name} {...f} error={fieldErrors[f.name]} />
                ))}
              </Section>
              <Section title="Documents" bn="ডকুমেন্ট">
                <p className="text-xs text-[var(--kf-mute)]">
                  JPG, PNG or PDF, up to {MAX_DOCUMENT_BYTES / (1024 * 1024)} MB each. Only KendraFi reviewers see them. ·
                  প্রতিটি সর্বোচ্চ ৫ এমবি; শুধু যাচাইকারীরা দেখতে পান।
                </p>
                {DOCUMENTS.map((d) => (
                  <div key={d.kind}>
                    <label htmlFor={d.kind} className="block text-xs font-bold text-[var(--kf-mute)] mb-1.5">
                      {d.label} <span className="font-normal">· {d.bn}</span>
                    </label>
                    <input
                      id={d.kind}
                      name={d.kind}
                      type="file"
                      required
                      accept="image/jpeg,image/png,application/pdf"
                      aria-invalid={Boolean(fieldErrors[d.kind])}
                      className={INPUT}
                    />
                    <FieldError code={fieldErrors[d.kind]} />
                  </div>
                ))}
              </Section>
            </>
          )}
          {error && (
            <p role="alert" className="text-xs font-semibold text-[var(--kf-accent-ink)]">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            data-variant="accent"
            className="kf-btn-paper w-full disabled:opacity-50"
          >
            {busy ? "Creating account… · তৈরি হচ্ছে…" : completing ? "Register shop · দোকান নিবন্ধন করুন" : invited ? "Sign up" : "Register shop · দোকান নিবন্ধন করুন"}
          </button>
        </form>

        {!completing && <div className="kf-loan__stub text-center">
          <a href="/login" className="text-xs font-semibold text-[var(--kf-peer)] hover:underline">
            Already have an account? Log in
          </a>
        </div>}
      </article>
    </main>
  );
}
