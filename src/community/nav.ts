import {
  BadgeCheck, BookOpen, Bookmark, GraduationCap, Search, Bot, Calendar, CalendarHeart, Clock, FileSpreadsheet, FolderKanban, HandHeart, Heart, HeartHandshake, KanbanSquare, LayoutGrid, Link2,
  Mail, Megaphone, MessagesSquare, Newspaper, Scissors, Trophy, User, Users, Wrench, type LucideIcon,
} from "lucide-react";

export type NavItem = { path: string; label: string; icon: LucideIcon; blurb: string };
export type NavGroup = { label: string; icon: LucideIcon; items: NavItem[]; solo?: boolean };

/**
 * Job boards, the application tracker and clients/invoices are off the menu: the app now serves
 * a Christian tech community, not freelancers. Their pages and routes remain.
 *
 * The sidebar, in order. A solo group is one link; the others open out. */
export const NAV: NavGroup[] = [
  { label: "Announcement", icon: Megaphone, solo: true, items: [{ path: "/workspace", label: "Announcement", icon: Megaphone, blurb: "News and what needs you today." }] },
  { label: "Desk", icon: LayoutGrid, items: [
    { path: "/workspace/board", label: "Task Board", icon: KanbanSquare, blurb: "To do, doing, done." },
    { path: "/workspace/time", label: "Task Time Tracker", icon: Clock, blurb: "Start/stop timer and weekly totals." },
    { path: "/workspace/sheet", label: "Sheet", icon: FileSpreadsheet, blurb: "A quick grid with CSV export." },
    { path: "/workspace/calendar", label: "Calendar", icon: Calendar, blurb: "Your month at a glance." },
    { path: "/workspace/links", label: "Links", icon: Link2, blurb: "Portals and docs you open every day." },
    { path: "/workspace/snippets", label: "Snippets", icon: Scissors, blurb: "Text you keep typing, one click to copy." },
  ] },
  { label: "Community", icon: Users, items: [
    { path: "/workspace/search", label: "Search", icon: Search, blurb: "Find members, resources, events, projects and posts." },
    { path: "/workspace/saved", label: "Saved", icon: Bookmark, blurb: "Everything you bookmarked." },
    { path: "/courses", label: "Free courses", icon: GraduationCap, blurb: "Short courses to take alone or with your team." },
    { path: "/workspace/needs", label: "Needs", icon: HeartHandshake, blurb: "What churches are asking for. Offer to help." },
    { path: "/workspace/skills", label: "Skills", icon: BadgeCheck, blurb: "Trusted members offering what they're good at." },
    { path: "/workspace/projects", label: "Projects", icon: FolderKanban, blurb: "What hackathon teams built, and where they need a hand." },
    { path: "/workspace/events", label: "Events", icon: CalendarHeart, blurb: "Meetups, demo days and workshops." },
    { path: "/workspace/resources", label: "Resources", icon: BookOpen, blurb: "Guides, templates and tools members recommend." },
    { path: "/workspace/members", label: "Members", icon: Users, blurb: "Find people by name or skill." },
    { path: "/workspace/messages", label: "Messages", icon: Mail, blurb: "Private conversations with other members." },
    { path: "/workspace/prayer", label: "Prayer wall", icon: Heart, blurb: "Share a request and pray for each other." },
    { path: "/workspace/feed", label: "Community", icon: Newspaper, blurb: "Posts, questions and wins." },
    { path: "/workspace/chat", label: "Chat", icon: MessagesSquare, blurb: "One room for everyone." },
    { path: "/workspace/leaderboard", label: "Leaderboard", icon: Trophy, blurb: "Points for helping out." },
  ] },
  { label: "Tools", icon: Wrench, items: [
    { path: "/workspace/tools", label: "Mini Tools", icon: Wrench, blurb: "Counters, converters and cleaners." },
    { path: "/workspace/ai", label: "AI Tools", icon: Bot, blurb: "Rewriter, proposals and cover letters." },
  ] },
  { label: "Everything", icon: LayoutGrid, solo: true, items: [{ path: "/workspace/everything", label: "Everything", icon: LayoutGrid, blurb: "Every tool on one page." }] },
];

/** Pages reached from the top bar or avatar menu rather than the sidebar. */
export const EXTRA: NavItem[] = [
  { path: "/workspace/profile", label: "Your profile", icon: User, blurb: "Photo, headline and skills." },
  { path: "/workspace/support", label: "Support Light Dunes", icon: HandHeart, blurb: "Pay or donate what you can." },
];

export const ALL_ITEMS: NavItem[] = [...NAV.flatMap((g) => g.items), ...EXTRA];

export function titleFor(path: string): string {
  if (path.startsWith("/workspace/feed/")) return "Community";
  if (path.startsWith("/workspace/projects/")) return "Projects";
  return ALL_ITEMS.find((i) => i.path === path)?.label ?? "Workspace";
}
