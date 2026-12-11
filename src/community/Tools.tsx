import { useState } from "react";
import { Clock, Copy, FileSpreadsheet, KeyRound, Type, type LucideIcon } from "lucide-react";
import { changeCase, cleanContacts, countText, decodeBase64, decodeJwt, encodeBase64, inZones, type CaseStyle } from "./tools-model";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";
const ghost = "inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-fg-soft hover:text-fg";

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" disabled={!text} onClick={() => navigator.clipboard?.writeText(text).then(() => setDone(true), () => {})} className={ghost}>
      <Copy size={13} aria-hidden /> {done ? "Copied" : "Copy"}
    </button>
  );
}

function WordCounter() {
  const [text, setText] = useState("");
  const c = countText(text);
  const styles: { id: CaseStyle; label: string }[] = [
    { id: "upper", label: "UPPER" }, { id: "lower", label: "lower" }, { id: "title", label: "Title Case" }, { id: "sentence", label: "Sentence case" },
  ];
  return (
    <div className="space-y-3">
      <label htmlFor="wc" className="sr-only">Text</label>
      <textarea id="wc" rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste your text" className={field} />
      <p className="text-sm text-fg-soft">{c.words} words · {c.characters} characters · {c.noSpaces} without spaces · about {c.minutes} min to read</p>
      <div className="flex flex-wrap gap-2">
        {styles.map((s) => <button key={s.id} type="button" onClick={() => setText(changeCase(text, s.id))} className={ghost}>{s.label}</button>)}
        <CopyButton text={text} />
      </div>
    </div>
  );
}

const ZONES = ["Asia/Manila", "Asia/Dubai", "Australia/Sydney", "Europe/London", "America/New_York", "America/Chicago", "America/Los_Angeles"];

function TimeZones() {
  const [zone, setZone] = useState("Asia/Manila");
  const [time, setTime] = useState("09:00");
  // Interpret the picked time as today in the picked zone.
  const now = new Date();
  const [h, m] = time.split(":").map(Number);
  const offset = (z: string) => {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: z, timeZoneName: "longOffset" }).formatToParts(now).find((x) => x.type === "timeZoneName")?.value ?? "GMT";
    const [, sign, hh, mm] = /GMT([+-])?(\d{2})?:?(\d{2})?/.exec(p) ?? [];
    return (sign === "-" ? -1 : 1) * ((Number(hh) || 0) * 60 + (Number(mm) || 0));
  };
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h || 0, m || 0) - offset(zone) * 60000);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <label htmlFor="tz-time" className="sr-only">Time</label>
        <input id="tz-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${field} w-auto`} />
        <label htmlFor="tz-zone" className="sr-only">In</label>
        <select id="tz-zone" value={zone} onChange={(e) => setZone(e.target.value)} className={`${field} w-auto`}>
          {ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ").split("/").pop()}</option>)}
        </select>
      </div>
      <ul className="divide-y divide-line rounded-card border border-line bg-panel">
        {inZones(at, ZONES).map((r) => (
          <li key={r.zone} className={`flex justify-between px-4 py-2 text-[15px] ${r.zone === zone ? "font-semibold text-accent-deep" : "text-fg"}`}>
            <span>{r.zone.replace(/_/g, " ").split("/").pop()}</span><span className="font-technical">{r.time}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ContactCleaner() {
  const [input, setInput] = useState("");
  const [result, setResult] = useState<{ clean: string; removed: number } | null>(null);
  function download() {
    if (!result) return;
    const url = URL.createObjectURL(new Blob([result.clean], { type: "text/csv" }));
    Object.assign(document.createElement("a"), { href: url, download: "contacts-clean.csv" }).click();
    URL.revokeObjectURL(url);
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-fg-soft">Paste a contact CSV with a header row. Duplicates by email are removed, emails are lowercased, and blank rows dropped.</p>
      <label htmlFor="csv-in" className="sr-only">CSV</label>
      <textarea id="csv-in" rows={8} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Name,Email,Phone" className={`${field} font-mono text-sm`} />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => setResult(cleanContacts(input))} disabled={!input.trim()} className={ghost}>Clean</button>
        {result && <button type="button" onClick={download} className={ghost}>Download CSV</button>}
      </div>
      {result && <p className="text-sm text-fg-soft" role="status">Removed {result.removed} row{result.removed === 1 ? "" : "s"}.</p>}
    </div>
  );
}

function Decoder() {
  const [input, setInput] = useState("");
  let output = "";
  let error = "";
  const run = (fn: () => string) => {
    try {
      output = fn();
    } catch (e) {
      error = e instanceof Error ? e.message : "That couldn't be read.";
    }
  };
  const [mode, setMode] = useState<"b64e" | "b64d" | "urle" | "urld" | "jwt">("jwt");
  if (input) {
    if (mode === "b64e") run(() => encodeBase64(input));
    if (mode === "b64d") run(() => decodeBase64(input));
    if (mode === "urle") run(() => encodeURIComponent(input));
    if (mode === "urld") run(() => decodeURIComponent(input));
    if (mode === "jwt") run(() => JSON.stringify(decodeJwt(input), null, 2));
  }
  const modes = [["jwt", "Decode JWT"], ["b64e", "Base64 encode"], ["b64d", "Base64 decode"], ["urle", "URL encode"], ["urld", "URL decode"]] as const;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What to do">
        {modes.map(([id, label]) => (
          <button key={id} type="button" role="radio" aria-checked={mode === id} onClick={() => setMode(id)} className={`${ghost} ${mode === id ? "border-accent text-accent-deep" : ""}`}>{label}</button>
        ))}
      </div>
      <label htmlFor="dec-in" className="sr-only">Input</label>
      <textarea id="dec-in" rows={5} value={input} onChange={(e) => setInput(e.target.value)} className={`${field} font-mono text-sm`} />
      {error ? <p className="text-sm text-red-600" role="alert">{error}</p> : <pre className="overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-canvas-sunk/40 p-3 text-sm text-fg">{output}</pre>}
      {mode === "jwt" && <p className="text-xs text-fg-faint">Shows what's inside the token; it does not check the signature.</p>}
      <CopyButton text={output} />
    </div>
  );
}

const TOOLS: { id: string; name: string; blurb: string; icon: LucideIcon; Tool: () => React.JSX.Element }[] = [
  { id: "words", name: "Word counter", blurb: "Counts, reading time and case changes.", icon: Type, Tool: WordCounter },
  { id: "zones", name: "Time zones", blurb: "A time in Manila, Dubai, Sydney, London and the US.", icon: Clock, Tool: TimeZones },
  { id: "contacts", name: "Contact cleaner", blurb: "Dedupe and tidy a contact CSV before import.", icon: FileSpreadsheet, Tool: ContactCleaner },
  { id: "decode", name: "Encode & decode", blurb: "Base64, URL and JWT.", icon: KeyRound, Tool: Decoder },
];

/** Small tools that run entirely in the browser. */
export default function Tools() {
  const [open, setOpen] = useState(TOOLS[0].id);
  const current = TOOLS.find((t) => t.id === open) ?? TOOLS[0];
  return (
    <div className="space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Mini tools</h1>
      <p className="text-[15px] text-muted">Everything here runs in your browser. Nothing you paste is uploaded.</p>
      <div className="grid gap-2 sm:grid-cols-4" role="tablist" aria-label="Tools">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={t.id === open} onClick={() => setOpen(t.id)} className={`rounded-card border p-3 text-left ${t.id === open ? "border-accent bg-accent/[0.07]" : "border-line bg-panel hover:border-accent/50"}`}>
            <t.icon size={18} aria-hidden className="text-accent-deep" />
            <span className="mt-1 block font-semibold text-fg">{t.name}</span>
            <span className="block text-xs text-fg-faint">{t.blurb}</span>
          </button>
        ))}
      </div>
      <section role="tabpanel" aria-label={current.name} className="rounded-card border border-line bg-panel p-4">
        <current.Tool />
      </section>
    </div>
  );
}
