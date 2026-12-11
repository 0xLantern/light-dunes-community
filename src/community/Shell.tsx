import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown, ChevronLeft, ChevronRight, Clock, ExternalLink, HandHeart, LifeBuoy, LogOut, Menu, MessageSquareText,
  MessagesSquare, Moon, PanelLeft, Pencil, Search, Sun, Timer, User, X,
} from "lucide-react";
import { get, post, type Me, type Profile as ProfileData } from "./api";
import { ALL_ITEMS, NAV, titleFor, type NavItem } from "./nav";
import { go, usePath } from "./router";
import Avatar from "./Avatar";
import AiTools from "./AiTools";
import Study from "./Study";
import Chat from "./Chat";
import Clients from "./Clients";
import { Board, CalendarPage, Links, Sheet, Snippets } from "./Desk";
import Everything from "./Everything";
import Feed, { Thread } from "./Feed";
import Home from "./Home";
import { Applications, Jobs } from "./Jobs";
import Leaderboard from "./Leaderboard";
import Needs from "./Needs";
import Projects, { ProjectPage } from "./Projects";
import Events from "./Events";
import Members, { MemberPage } from "./Members";
import Messages, { Conversation } from "./Messages";
import { SavedPage, SearchPage } from "./Find";
import PrayerWall from "./Prayer";
import Skills from "./Skills";
import Resources from "./Resources";
import Notifications from "./Notifications";
import Profile from "./Profile";
import Support from "./Support";
import TimeTracker from "./TimeTracker";
import Tools from "./Tools";

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } },
};

const iconButton = "grid size-10 place-items-center rounded-full border border-line bg-panel text-fg-soft transition hover:text-fg";

function useTheme(): [string, () => void] {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? "light");
  return [theme, () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    store.set("hack-theme", next);
    setTheme(next);
  }];
}

function link(e: React.MouseEvent, to: string, after?: () => void) {
  e.preventDefault();
  go(to);
  after?.();
}

/** The clock card at the top of the sidebar: local time and zone. */
function ClockCard() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const city = zone.split("/").pop()?.replace(/_/g, " ") ?? "";
  const offset = -now.getTimezoneOffset() / 60;
  const [time, ampm] = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).split(" ");
  return (
    <div className="flex items-baseline justify-between rounded-card border border-line bg-panel px-4 py-3 shadow-card">
      <p className="font-display text-2xl font-bold text-fg">{time}<span className="ml-1 text-xs font-semibold">{ampm}</span></p>
      <p className="text-xs font-semibold text-fg-soft">{city} GMT{offset >= 0 ? "+" : ""}{offset}</p>
    </div>
  );
}

/** Up to four favourite pages, kept in this browser. */
function Shortcuts({ collapsed }: { collapsed: boolean }) {
  const [paths, setPaths] = useState<string[]>(() => JSON.parse(store.get("hack-shortcuts") ?? "[]") as string[]);
  const [editing, setEditing] = useState(false);
  const toggle = (p: string) => {
    const next = paths.includes(p) ? paths.filter((x) => x !== p) : [...paths, p].slice(-4);
    setPaths(next);
    store.set("hack-shortcuts", JSON.stringify(next));
  };
  if (collapsed) return null;
  const items = paths.map((p) => ALL_ITEMS.find((i) => i.path === p)).filter((i): i is NavItem => Boolean(i));
  return (
    <div className="rounded-card border border-line bg-panel p-4 shadow-card">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold uppercase tracking-[0.16em] text-fg-soft">Shortcuts</p>
        <button type="button" aria-label="Edit shortcuts" aria-pressed={editing} onClick={() => setEditing(!editing)} className="text-fg-faint hover:text-fg"><Pencil size={14} aria-hidden /></button>
      </div>
      {editing ? (
        <ul className="mt-2 max-h-52 space-y-1 overflow-auto text-sm">
          {ALL_ITEMS.map((i) => (
            <li key={i.path}>
              <label className="flex items-center gap-2 text-fg-soft">
                <input type="checkbox" checked={paths.includes(i.path)} onChange={() => toggle(i.path)} /> {i.label}
              </label>
            </li>
          ))}
        </ul>
      ) : items.length ? (
        <ul className="mt-2 grid grid-cols-2 gap-2">
          {items.map((i) => (
            <li key={i.path}>
              <a href={i.path} onClick={(e) => link(e, i.path)} className="flex flex-col items-center gap-1 rounded-xl border border-line p-2 text-center text-[11px] font-semibold text-fg-soft hover:text-fg">
                <i.icon size={16} aria-hidden /> {i.label}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className="mt-3 w-full rounded-xl border border-dashed border-line py-4 text-sm font-semibold text-fg-soft hover:text-fg">Pick your shortcuts</button>
      )}
    </div>
  );
}

function Sidebar({ path, collapsed, onCollapse, onNavigate }: { path: string; collapsed: boolean; onCollapse: () => void; onNavigate: () => void }) {
  const activeGroup = NAV.find((g) => g.items.some((i) => path === i.path || path.startsWith(`${i.path}/`)))?.label;
  const [open, setOpen] = useState<string | null>(activeGroup ?? null);
  const row = "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition";

  return (
    <div className="flex h-full flex-col gap-4">
      <div className="flex items-center gap-3 px-1">
        {/* The Light Dunes tile (brand/icon.svg); it stands alone when the sidebar is collapsed. */}
        <svg viewBox="0 0 48 48" role="img" aria-label="Light Dunes" className="size-11 shrink-0">
          <rect x="2" y="2" width="44" height="44" rx="12" fill="#1F6F6B" />
          <circle cx="31" cy="17" r="5.5" fill="#E9A23B" />
          <path d="M6 33c6-6 11-6 17-3s12 3 19-3v9a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8z" fill="#D9B98A" />
        </svg>
        {!collapsed && <span aria-hidden className="whitespace-nowrap font-display text-xl font-semibold text-fg">Light Dunes</span>}
        <button type="button" onClick={onCollapse} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} className="ml-auto hidden size-9 place-items-center rounded-xl border border-line bg-panel text-fg-soft hover:text-fg md:grid">
          {collapsed ? <ChevronRight size={16} aria-hidden /> : <ChevronLeft size={16} aria-hidden />}
        </button>
      </div>
      {!collapsed && <ClockCard />}

      <nav aria-label="Workspace" className="space-y-1">
        {NAV.map((g) => {
          if (g.solo) {
            const it = g.items[0];
            const active = path === it.path;
            return (
              <a key={g.label} href={it.path} onClick={(e) => link(e, it.path, onNavigate)} aria-current={active ? "page" : undefined} title={collapsed ? g.label : undefined}
                className={`${row} ${active ? "bg-accent/10 font-semibold text-accent" : "text-fg-soft hover:bg-canvas-sunk hover:text-fg"}`}>
                <g.icon size={18} aria-hidden /> {!collapsed && g.label}
              </a>
            );
          }
          const expanded = open === g.label && !collapsed;
          return (
            <div key={g.label}>
              <button type="button" onClick={() => (collapsed ? onCollapse() : setOpen(expanded ? null : g.label))} aria-expanded={expanded} title={collapsed ? g.label : undefined}
                className={`${row} ${activeGroup === g.label ? "text-fg" : "text-fg-soft"} hover:bg-canvas-sunk hover:text-fg`}>
                <g.icon size={18} aria-hidden />
                {!collapsed && <><span>{g.label}</span>{expanded ? <ChevronDown size={16} aria-hidden className="ml-auto" /> : <ChevronRight size={16} aria-hidden className="ml-auto" />}</>}
              </button>
              {expanded && (
                <ul className="mb-1 ml-5 space-y-0.5 border-l border-line pl-3">
                  {g.items.map((it) => {
                    const active = path === it.path || path.startsWith(`${it.path}/`);
                    return (
                      <li key={it.path}>
                        <a href={it.path} onClick={(e) => link(e, it.path, onNavigate)} aria-current={active ? "page" : undefined}
                          className={`flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm ${active ? "bg-accent/10 font-semibold text-accent" : "text-fg-soft hover:bg-canvas-sunk hover:text-fg"}`}>
                          <it.icon size={15} aria-hidden /> {it.label}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      <div className="mt-auto space-y-3">
        <Shortcuts collapsed={collapsed} />
        <div className="space-y-0.5 border-t border-line pt-3">
          <button type="button" onClick={onCollapse} className={`${row} hidden text-fg-soft hover:bg-canvas-sunk hover:text-fg md:flex`}><PanelLeft size={17} aria-hidden /> {!collapsed && "Rail layout"}</button>
          <a href="/workspace/feed" onClick={(e) => link(e, "/workspace/feed", onNavigate)} className={`${row} text-fg-soft hover:bg-canvas-sunk hover:text-fg`}><MessageSquareText size={17} aria-hidden /> {!collapsed && "Feedback"}</a>
          <a href="mailto:hi@xerxesduane.com?subject=Light%20Dunes%20support" className={`${row} text-fg-soft hover:bg-canvas-sunk hover:text-fg`}><LifeBuoy size={17} aria-hidden /> {!collapsed && "File Support Ticket"}</a>
          <a href="/workspace/support" onClick={(e) => link(e, "/workspace/support", onNavigate)} className={`${row} text-fg-soft hover:bg-canvas-sunk hover:text-fg`}><ExternalLink size={17} aria-hidden /> {!collapsed && "Support Light Dunes"}</a>
        </div>
      </div>
    </div>
  );
}

/** Ctrl/Cmd+K: jump to any page by name. */
function Search_({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const results = useMemo(() => ALL_ITEMS.filter((i) => `${i.label} ${i.blurb}`.toLowerCase().includes(q.toLowerCase())), [q]);
  const open = (i: NavItem | undefined) => { if (i) { go(i.path); onClose(); } };
  return (
    <div className="fixed inset-0 z-50 grid place-items-start bg-black/30 p-4 pt-[12vh]" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="mx-auto w-full max-w-lg overflow-hidden rounded-card border border-line bg-panel shadow-pop">
        <div className="flex items-center gap-2 border-b border-line px-4">
          <Search size={17} aria-hidden className="text-fg-faint" />
          <input autoFocus aria-label="Search pages" placeholder="Search tools and pages" value={q} onChange={(e) => { setQ(e.target.value); setIndex(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)); }
              if (e.key === "Enter") open(results[index]);
            }}
            className="w-full bg-transparent py-3 text-[15px] text-fg outline-none" />
        </div>
        <ul className="max-h-80 overflow-auto p-2" role="listbox">
          {results.map((i, n) => (
            <li key={i.path} role="option" aria-selected={n === index}>
              <button type="button" onMouseEnter={() => setIndex(n)} onClick={() => open(i)} className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${n === index ? "bg-accent/10" : ""}`}>
                <i.icon size={16} aria-hidden className="text-accent" />
                <span><span className="block text-sm font-semibold text-fg">{i.label}</span><span className="block text-xs text-fg-faint">{i.blurb}</span></span>
              </button>
            </li>
          ))}
          {results.length === 0 && <li className="p-3 text-sm text-fg-faint">Nothing matches.</li>}
        </ul>
      </div>
    </div>
  );
}

function AvatarMenu({ me, profile, onSignOut }: { me: Me; profile: ProfileData | null; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Account menu" className="flex items-center gap-1 rounded-full border border-line bg-panel p-1 pr-2">
        <Avatar code={profile?.code ?? ""} version={profile?.avatar ?? 0} name={me.name} size={32} />
        <ChevronDown size={14} aria-hidden className="text-fg-soft" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-56 rounded-card border border-line bg-panel p-2 shadow-pop">
          <p className="truncate px-3 py-2 text-sm font-semibold text-fg">{me.name}<span className="block truncate text-xs font-normal text-fg-faint">{me.email}</span></p>
          <a href="/workspace/profile" onClick={(e) => link(e, "/workspace/profile", () => setOpen(false))} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-fg-soft hover:bg-canvas-sunk hover:text-fg"><User size={15} aria-hidden /> Your profile</a>
          <a href="/workspace/support" onClick={(e) => link(e, "/workspace/support", () => setOpen(false))} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-fg-soft hover:bg-canvas-sunk hover:text-fg"><HandHeart size={15} aria-hidden /> Support Light Dunes</a>
          <button type="button" onClick={onSignOut} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-fg-soft hover:bg-canvas-sunk hover:text-fg"><LogOut size={15} aria-hidden /> Sign out</button>
        </div>
      )}
    </div>
  );
}

/** The signed-in frame: sidebar, top bar, and the current page. */
export default function Shell({ me }: { me: Me }) {
  const path = usePath();
  const [theme, toggleTheme] = useTheme();
  const [collapsed, setCollapsed] = useState(() => store.get("hack-rail") === "1");
  const [drawer, setDrawer] = useState(false);
  const [search, setSearch] = useState(false);
  const [profile, setProfile] = useState<ProfileData | null>(null);

  useEffect(() => {
    get<{ profile: ProfileData }>("profile").then((d) => setProfile(d.profile), () => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearch(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const collapse = () => {
    setCollapsed((c) => {
      store.set("hack-rail", c ? "0" : "1");
      return !c;
    });
  };

  async function signOut() {
    await post("signout", {}).catch(() => {});
    window.location.href = "/workspace";
  }

  let page;
  if (path === "/workspace" || path === "/") page = <Home me={me} />;
  else if (path === "/workspace/profile") page = <Profile profile={profile} onSaved={setProfile} />;
  else if (path === "/workspace/feed") page = <Feed />;
  else if (path.startsWith("/workspace/feed/")) page = <Thread id={path.slice("/workspace/feed/".length)} />;
  else if (path === "/workspace/leaderboard") page = <Leaderboard />;
  else if (path === "/workspace/needs") page = <Needs />;
  else if (path === "/workspace/projects") page = <Projects />;
  else if (path === "/workspace/resources") page = <Resources />;
  else if (path === "/workspace/members") page = <Members />;
  else if (path === "/workspace/messages") page = <Messages />;
  else if (path === "/workspace/saved") page = <SavedPage />;
  else if (path === "/workspace/search") page = <SearchPage />;
  else if (path.startsWith("/workspace/messages/")) page = <Conversation code={path.slice("/workspace/messages/".length)} />;
  else if (path.startsWith("/workspace/members/")) page = <MemberPage code={path.slice("/workspace/members/".length)} />;
  else if (path === "/workspace/events") page = <Events />;
  else if (path === "/workspace/prayer") page = <PrayerWall />;
  else if (path === "/workspace/skills") page = <Skills />;
  else if (path.startsWith("/workspace/projects/")) page = <ProjectPage id={path.slice("/workspace/projects/".length)} />;
  else if (path === "/workspace/chat") page = <Chat />;
  else if (path === "/workspace/board") page = <Board />;
  else if (path === "/workspace/sheet") page = <Sheet />;
  else if (path === "/workspace/calendar") page = <CalendarPage />;
  else if (path === "/workspace/links") page = <Links />;
  else if (path === "/workspace/snippets") page = <Snippets />;
  else if (path === "/workspace/time") page = <TimeTracker />;
  else if (path === "/workspace/clients") page = <Clients myName={me.name} />;
  else if (path === "/workspace/tools") page = <Tools />;
  else if (path === "/workspace/ai") page = <AiTools />;
  else if (path === "/workspace/study") page = <Study />;
  else if (path === "/workspace/jobs") page = <Jobs />;
  else if (path === "/workspace/applications") page = <Applications />;
  else if (path === "/workspace/everything") page = <Everything />;
  else if (path === "/workspace/support") page = <Support />;
  else page = <p className="text-[15px] text-fg-soft">That page doesn't exist. Try search (Ctrl K).</p>;

  return (
    <div className="flex min-h-dvh">
      <aside className={`sticky top-0 hidden h-dvh shrink-0 overflow-y-auto border-r border-line p-4 md:block ${collapsed ? "w-[88px]" : "w-[300px]"}`}>
        <Sidebar path={path} collapsed={collapsed} onCollapse={collapse} onNavigate={() => {}} />
      </aside>

      {drawer && (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/30" onClick={() => setDrawer(false)} />
          <div className="absolute inset-y-0 left-0 w-80 overflow-y-auto bg-canvas p-4 shadow-pop">
            <button type="button" onClick={() => setDrawer(false)} aria-label="Close menu" className={`mb-3 ${iconButton}`}><X size={17} aria-hidden /></button>
            <Sidebar path={path} collapsed={false} onCollapse={() => {}} onNavigate={() => setDrawer(false)} />
          </div>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-canvas/80 px-4 py-3 backdrop-blur md:px-8">
          <button type="button" onClick={() => setDrawer(true)} aria-label="Open menu" className={`md:hidden ${iconButton}`}><Menu size={17} aria-hidden /></button>
          <p className="hidden shrink-0 font-display text-lg font-semibold text-fg sm:block">{titleFor(path)}</p>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => setSearch(true)} className="hidden items-center gap-3 rounded-full border border-line bg-panel px-4 py-2 text-fg-faint sm:flex">
              <Search size={16} aria-hidden /> <span className="text-sm">Search…</span>
              <kbd className="rounded-md border border-line px-1.5 text-[11px] font-semibold text-fg-soft">Ctrl K</kbd>
            </button>
            <a href="/workspace/time" onClick={(e) => link(e, "/workspace/time")} aria-label="Time tracker" className={`hidden sm:grid ${iconButton}`}><Timer size={17} aria-hidden /></a>
            <a href="/workspace/chat" onClick={(e) => link(e, "/workspace/chat")} aria-label="Chat" className={`hidden sm:grid ${iconButton}`}><MessagesSquare size={17} aria-hidden /></a>
            <Notifications />
            <a href="/workspace/calendar" onClick={(e) => link(e, "/workspace/calendar")} aria-label="Calendar" className={`hidden sm:grid ${iconButton}`}><Clock size={17} aria-hidden /></a>
            <button type="button" onClick={toggleTheme} aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"} className={iconButton}>
              {theme === "dark" ? <Moon size={17} aria-hidden /> : <Sun size={17} aria-hidden />}
            </button>
            <a href="/workspace/support" onClick={(e) => link(e, "/workspace/support")} className="hidden rounded-full border border-line bg-panel px-4 py-2 text-sm font-semibold text-fg hover:border-accent sm:block">Donate</a>
            <AvatarMenu me={me} profile={profile} onSignOut={() => void signOut()} />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-8 lg:p-12">{page}</main>
      </div>
      {search && <Search_ onClose={() => setSearch(false)} />}
    </div>
  );
}
