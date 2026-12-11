import { useState, type FormEvent } from "react";
import { post } from "./api";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";

/** The workspace's door: an emailed link, no password. */
export default function SignIn() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    setError("");
    try {
      await post("signin", { name, email, next: "workspace" });
      setState("sent");
    } catch (err) {
      setState("idle");
      setError(err instanceof Error ? err.message : "That didn't send. Try again.");
    }
  }
  return (
    <main className="grid min-h-dvh place-items-center p-4">
      <div className="w-full max-w-sm space-y-4 rounded-card border border-line bg-panel p-6 shadow-card">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold text-fg">Light Dunes Community</h1>
          <p className="text-[15px] text-fg-soft">People in tech, serving across the UAE.</p>
        </div>
        {state === "sent" ? (
          <p className="text-[15px] text-fg-soft" role="status">Check your inbox for a sign-in link. It works for 15 minutes.</p>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <p className="text-[15px] text-muted">Free for everyone. No password: we'll email you a link.</p>
            <div>
              <label htmlFor="si-name" className="block text-sm font-semibold text-fg">First name</label>
              <input id="si-name" autoComplete="given-name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={field} />
            </div>
            <div>
              <label htmlFor="si-email" className="block text-sm font-semibold text-fg">Email</label>
              <input id="si-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
            </div>
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
            <button type="submit" disabled={state === "sending"} className="w-full rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60">
              {state === "sending" ? "Sending…" : "Email me a link"}
            </button>
          </form>
        )}
        <p className="border-t border-line pt-3 font-display text-sm italic text-fg-faint">Many grains, one dune.</p>
      </div>
    </main>
  );
}
