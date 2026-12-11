// The workspace's calls to /api/community (api/_community.ts, api/_workspace.ts).
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

import { demo, demoAnswer } from "./demo";

const URL_BASE = "/api/community";

async function handle<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.ok) return data;
  // An expired session anywhere sends the app back to sign-in.
  if (res.status === 401) window.dispatchEvent(new Event("community:signed-out"));
  throw new ApiError(res.status, data.error ?? "Something went wrong. Try again.");
}

export async function get<T>(action: string, query: Record<string, string> = {}): Promise<T> {
  const qs = new URLSearchParams({ action, ...query });
  if (demo) return handle<T>(demoAnswer(action));
  return handle<T>(await fetch(`${URL_BASE}?${qs}`, { credentials: "same-origin" }));
}

export async function post<T>(action: string, body: unknown): Promise<T> {
  if (demo) return handle<T>(demoAnswer(action));
  return handle<T>(
    await fetch(`${URL_BASE}?action=${encodeURIComponent(action)}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

export type Me = { name: string; email: string; link: string };
export type Profile = {
  name: string;
  code: string;
  headline: string;
  bio: string;
  website: string;
  tags: string[];
  avatar: number;
  joined: number;
  pro?: boolean;
  email?: string;
  /** Open to mentoring requests; buddy (own profile only) volunteers as a welcome buddy. */
  mentor?: boolean;
  buddy?: boolean;
};
export type Announcement = { id: string; title: string; body: string; at: number; updatedAt: number };
export type Notification = { id: string; kind: string; text: string; href: string; at: number };
