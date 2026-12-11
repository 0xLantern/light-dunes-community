import { useEffect, useState } from "react";
import { HandHeart } from "lucide-react";
import { get, post } from "./api";
import { MAX_DONATION, MIN_DONATION } from "./plans";

type Plan = {
  supporter: boolean;
  supporterUntil: number | null;
  suggested: number[];
  currency: string;
  pending: { amount: number; at: number } | null;
  instructions: string;
};

const field = "w-full rounded-xl border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";

/** Pay or donate what you can. Everything stays free either way. */
export default function Support() {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [amount, setAmount] = useState("25");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    get<Plan>("plan").then(setPlan, (err: Error) => setError(err.message));
  }, [version]);

  async function tell() {
    setError("");
    try {
      await post("plan-request", { amount: Number(amount), note });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That didn't send.");
    }
  }

  if (!plan) return <p className="text-sm text-fg-faint" role="status">{error || "Loading…"}</p>;
  const until = plan.supporterUntil ? new Date(plan.supporterUntil).toLocaleDateString(undefined, { dateStyle: "long" }) : "";

  return (
    <div className="max-w-2xl space-y-6">
      <header className="space-y-3">
        <span className="grid size-14 place-items-center rounded-full bg-accent/10 text-accent"><HandHeart size={26} aria-hidden /></span>
        <h1 className="font-display text-4xl font-extrabold text-fg">Pay or donate what you can</h1>
        <p className="text-lg text-fg-soft">Light Dunes is a non-profit community serving the Church in the UAE. Every tool is free for everyone, always. Donations keep it running: hosting, email, and the AI tools.</p>
        {plan.supporter && <p className="rounded-xl bg-accent/10 px-4 py-3 font-semibold text-accent">Thank you! You're a Supporter until {until}.</p>}
      </header>

      {plan.instructions && (
        <section className="rounded-card border border-line bg-panel p-5 shadow-card">
          <h2 className="font-semibold text-fg">How to donate</h2>
          <p className="mt-2 whitespace-pre-line text-[15px] text-fg-soft">{plan.instructions}</p>
        </section>
      )}

      {plan.pending ? (
        <p className="rounded-card border border-line bg-panel p-5 text-[15px] text-fg-soft shadow-card">
          We're confirming your donation of {plan.currency} {plan.pending.amount}. Thank you! You'll get a notification once it's in.
        </p>
      ) : (
        <section aria-labelledby="tell-h" className="space-y-4 rounded-card border border-line bg-panel p-5 shadow-card">
          <h2 id="tell-h" className="font-semibold text-fg">Donated? Tell us, and we'll thank you with a Supporter badge for a year</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Suggested amounts">
            {plan.suggested.map((s) => (
              <button key={s} type="button" aria-pressed={amount === String(s)} onClick={() => setAmount(String(s))}
                className={`rounded-full border px-4 py-2 text-sm font-semibold ${amount === String(s) ? "border-accent bg-accent/10 text-accent" : "border-line text-fg-soft"}`}>
                {plan.currency} {s}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="don-amount" className="block text-sm font-semibold text-fg">Amount ({plan.currency})</label>
              <input id="don-amount" type="number" min={MIN_DONATION} max={MAX_DONATION} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
            </div>
            <div>
              <label htmlFor="don-note" className="block text-sm font-semibold text-fg">Payment reference (optional)</label>
              <input id="don-note" maxLength={300} placeholder="e.g. transfer reference" value={note} onChange={(e) => setNote(e.target.value)} className={field} />
            </div>
          </div>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button type="button" onClick={() => void tell()} className="rounded-full bg-accent px-5 py-2.5 text-sm font-semibold text-on-accent hover:brightness-110">I've donated</button>
          <p className="text-xs text-fg-faint">Nothing is charged here. Can't donate right now? You're just as welcome.</p>
        </section>
      )}
    </div>
  );
}
