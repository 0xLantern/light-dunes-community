import { NAV } from "./nav";
import { go } from "./router";

/** Every tool on one page, grouped like the sidebar. */
export default function Everything() {
  return (
    <div className="space-y-8">
      <h1 className="font-display text-4xl font-extrabold text-fg">Everything</h1>
      {NAV.filter((g) => !g.solo).map((g) => (
        <section key={g.label} aria-labelledby={`g-${g.label}`} className="space-y-3">
          <h2 id={`g-${g.label}`} className="text-sm font-bold uppercase tracking-[0.16em] text-fg-soft">{g.label}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((i) => (
              <li key={i.path}>
                <a href={i.path} onClick={(e) => { e.preventDefault(); go(i.path); }} className="flex h-full items-start gap-3 rounded-card border border-line bg-panel p-4 shadow-card transition hover:border-accent">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent"><i.icon size={18} aria-hidden /></span>
                  <span>
                    <span className="block font-semibold text-fg">{i.label}</span>
                    <span className="block text-sm text-fg-faint">{i.blurb}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
