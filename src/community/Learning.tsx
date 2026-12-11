import { useEffect, useState } from "react";
import { Check, Download } from "lucide-react";
import { get, post } from "./api";
import { Frame, InlineSignIn } from "./Courses";
import { t } from "./i18n";

// Learning paths (/paths, /paths/<slug>) and the team leader's dashboard (/teams/dashboard), from api/_learning.ts.

type PathCourse = { slug: string; title: string; summary: string; lessons: number; finished?: boolean };
type PathCard = { slug: string; title: string; summary: string; courses: PathCourse[] };
type PathView = PathCard & { signedIn: boolean; cert: string | null };
type Dashboard = {
  teams: { id: string; name: string; course: string; size: number }[];
  people: { name: string; progress: { team: string; course: string; done: number; total: number; cert: string | null }[]; workshops: { title: string; when: number }[] }[];
};

const button = "rounded-full bg-accent px-4 py-2 text-sm font-semibold text-on-accent transition hover:brightness-110 disabled:opacity-60";
const card = "space-y-2 rounded-card border border-line bg-panel p-5";

/** /paths */
export function PathsPage() {
  const [items, setItems] = useState<PathCard[] | null>(null);
  useEffect(() => { get<{ items: PathCard[] }>("paths").then((d) => setItems(d.items), () => setItems([])); }, []);
  return (
    <Frame>
      <div className="space-y-6">
        <header className="space-y-2">
          <h1 className="font-display text-3xl font-semibold text-fg">{t("Learning paths")}</h1>
          <p className="max-w-prose text-[15px] text-muted">{t("A few free courses in a sensible order. Finish them all for a path certificate.")}</p>
        </header>
        {items === null ? <p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p>
          : items.length === 0 ? <p className="text-[15px] text-muted">{t("New paths are on the way. Check back soon.")}</p>
          : (
            <ul className="grid gap-4 sm:grid-cols-2">
              {items.map((p) => (
                <li key={p.slug}>
                  <a href={`/paths/${p.slug}`} className={`block h-full ${card} hover:border-accent`}>
                    <h2 className="font-display text-xl font-semibold text-fg">{p.title}</h2>
                    {p.summary && <p className="text-[15px] text-fg-soft">{p.summary}</p>}
                    <p className="text-sm text-fg-faint">{p.courses.length} {t(p.courses.length === 1 ? "course" : "courses")} · {t("Free")}</p>
                  </a>
                </li>
              ))}
            </ul>
          )}
      </div>
    </Frame>
  );
}

/** /paths/<slug> */
export function PathPage({ slug }: { slug: string }) {
  const [p, setP] = useState<PathView | null | "missing">(null);
  const [error, setError] = useState("");
  useEffect(() => { get<PathView>("path", { slug }).then(setP, () => setP("missing")); }, [slug]);
  if (p === null) return <Frame><p className="text-sm text-fg-faint" role="status">{t("Loading…")}</p></Frame>;
  if (p === "missing") return <Frame><p className="text-[15px] text-muted">{t("This path isn't available.")} <a href="/paths" className="font-semibold text-accent hover:underline">{t("See all paths")}</a></p></Frame>;
  const view = p;
  const done = view.courses.filter((c) => c.finished).length;
  async function claim() {
    setError("");
    try { const r = await post<{ cert: string }>("path-cert", { slug }); setP({ ...view, cert: r.cert }); } catch (e) { setError(e instanceof Error ? e.message : t("Something went wrong. Try again.")); }
  }
  return (
    <Frame>
      <div className="mx-auto max-w-2xl space-y-6">
        <header className="space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-accent">{t("Learning path")}</p>
          <h1 className="font-display text-3xl font-semibold text-fg">{view.title}</h1>
          {view.summary && <p className="text-[15px] text-muted">{view.summary}</p>}
          {view.signedIn && <p className="text-sm text-fg-soft">{done} / {view.courses.length} {t("finished")}</p>}
        </header>
        <ol className="space-y-3">
          {view.courses.map((c, i) => (
            <li key={c.slug}>
              <a href={`/courses/${c.slug}`} className={`flex gap-3 ${card} hover:border-accent`}>
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line text-sm font-semibold text-fg">
                  {c.finished ? <Check size={16} className="text-emerald-600" aria-label={t("Finished")} /> : i + 1}
                </span>
                <span className="space-y-1">
                  <span className="block font-display text-lg font-semibold text-fg">{c.title}</span>
                  {c.summary && <span className="block text-[15px] text-fg-soft">{c.summary}</span>}
                </span>
              </a>
            </li>
          ))}
        </ol>
        {!view.signedIn ? (
          <InlineSignIn next={`/paths/${slug}`} title={t("Sign in to track your path")} />
        ) : view.cert ? (
          <p className="rounded-card border border-accent bg-panel p-4 text-[15px] text-fg">{t("You finished this path.")} <a href={`/certificate/${view.cert}`} className="font-semibold text-accent hover:underline">{t("View your certificate")}</a></p>
        ) : done === view.courses.length ? (
          <div className="space-y-2">
            <button type="button" className={button} onClick={() => void claim()}>{t("Get your certificate")}</button>
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          </div>
        ) : (
          <p className="text-sm text-fg-faint">{t("Finish every course to get the path certificate.")}</p>
        )}
      </div>
    </Frame>
  );
}

/** A CSV cell, safe to open in a spreadsheet (no formulas). */
const cell = (v: unknown) => {
  const s = String(v ?? "");
  return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

function downloadCsv(d: Dashboard) {
  const rows = [["Name", "Team", "Course", "Lessons done", "Lessons", "Certificate", "Workshops"],
    ...d.people.flatMap((p) => p.progress.map((x) => [p.name, x.team, x.course, x.done, x.total, x.cert ? "yes" : "", p.workshops.map((w) => w.title).join("; ")]))];
  const blob = new Blob([rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "team-progress.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

/** /teams/dashboard: every team the member leads, with each person's progress and workshops. */
export function TeamDashboard() {
  const [d, setD] = useState<Dashboard | null | "signin">(null);
  useEffect(() => { get<Dashboard>("team-dashboard").then(setD, () => setD("signin")); }, []);
  if (d === null) return <Frame><p className="text-sm text-fg-faint" role="status">Loading…</p></Frame>;
  if (d === "signin") return <Frame><div className="mx-auto max-w-xl"><InlineSignIn next="/teams/dashboard" title="Sign in to see your teams" note="Enter your email and we'll send you a link back to your team dashboard. No password." sent="Check your inbox for a link. It brings you straight back here." /></div></Frame>;
  return (
    <Frame>
      <div className="space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1">
            <h1 className="font-display text-3xl font-semibold text-fg">Team dashboard</h1>
            <p className="text-[15px] text-muted">Everyone in the teams you lead, and how far they got.</p>
          </div>
          {d.people.length > 0 && <button type="button" className={`${button} inline-flex items-center gap-2`} onClick={() => downloadCsv(d)}><Download size={16} aria-hidden /> Download CSV</button>}
        </header>
        {d.teams.length === 0 ? (
          <p className="text-[15px] text-muted">You don't lead a team yet. Open any <a href="/courses" className="font-semibold text-accent hover:underline">free course</a> and start one from the course page.</p>
        ) : (
          <>
            <ul className="flex flex-wrap gap-2">
              {d.teams.map((x) => <li key={x.id} className="rounded-full border border-line bg-panel px-3 py-1 text-sm text-fg">{x.name} · {x.course} · {x.size} {x.size === 1 ? "person" : "people"}</li>)}
            </ul>
            <div className="overflow-x-auto rounded-card border border-line">
              <table className="w-full text-left text-sm">
                <thead className="bg-panel text-fg">
                  <tr><th className="p-3">Name</th><th className="p-3">Courses</th><th className="p-3">Workshops</th></tr>
                </thead>
                <tbody>
                  {d.people.map((p, i) => (
                    <tr key={i} className="border-t border-line align-top">
                      <td className="p-3 font-semibold text-fg">{p.name}</td>
                      <td className="space-y-1 p-3 text-fg-soft">
                        {p.progress.map((x, j) => (
                          <div key={j} className="flex items-center gap-2">
                            <span className="w-40 truncate">{x.course}</span>
                            <span className="h-2 w-24 overflow-hidden rounded-full bg-line"><span className="block h-full bg-accent" style={{ width: `${x.total ? (x.done / x.total) * 100 : 0}%` }} /></span>
                            <span className="text-fg-faint">{x.cert ? "Finished" : `${x.done}/${x.total}`}</span>
                          </div>
                        ))}
                      </td>
                      <td className="p-3 text-fg-soft">{p.workshops.length ? p.workshops.map((w) => w.title).join(", ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Frame>
  );
}
