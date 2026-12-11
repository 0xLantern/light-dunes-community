import { useState, type FormEvent } from "react";
import { post, type Profile as ProfileData } from "./api";
import { resizeToWebp } from "./imageResize";
import Avatar, { ProBadge } from "./Avatar";

const field = "w-full rounded-lg border border-line bg-canvas px-3 py-2 text-[15px] text-fg focus:border-accent focus:outline-none";

type Form = { name: string; headline: string; bio: string; website: string; tags: string; mentor: boolean; buddy: boolean };

/** The member's own profile: what other members see beside their posts. */
export default function Profile({ profile, onSaved }: { profile: ProfileData | null; onSaved: (p: ProfileData) => void }) {
  if (!profile) return <p className="text-sm text-fg-faint" role="status">Loading…</p>;
  return <ProfileForm profile={profile} onSaved={onSaved} />;
}

function ProfileForm({ profile, onSaved }: { profile: ProfileData; onSaved: (p: ProfileData) => void }) {
  const [form, setForm] = useState<Form>(() => ({ name: profile.name, headline: profile.headline, bio: profile.bio, website: profile.website, tags: profile.tags.join(", "), mentor: !!profile.mentor, buddy: !!profile.buddy }));
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(e: FormEvent) {
    e.preventDefault();
    setError("");
    setStatus("");
    try {
      const tags = form.tags.split(",").map((t) => t.trim()).filter(Boolean);
      const d = await post<{ profile: ProfileData }>("profile", { ...form, tags });
      onSaved(d.profile);
      setStatus("Saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not save.");
    }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setStatus("Uploading…");
    try {
      const dataUrl = await resizeToWebp(file);
      const d = await post<{ avatar: number }>("avatar", { dataUrl });
      onSaved({ ...profile, avatar: d.avatar });
      setStatus("Photo updated.");
    } catch (err) {
      setStatus("");
      setError(err instanceof Error ? err.message : "That photo did not upload.");
    }
  }

  return (
    <form onSubmit={save} className="max-w-xl space-y-4">
      <h1 className="font-display text-3xl font-semibold text-fg">Your profile{profile.pro && <ProBadge />}</h1>
      <div className="flex items-center gap-4">
        <Avatar code={profile.code} version={profile.avatar} name={profile.name} size={72} />
        <label className="cursor-pointer rounded-full border border-line px-4 py-2 text-sm font-semibold text-fg-soft hover:text-fg">
          Change photo
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
        </label>
      </div>
      <div>
        <label htmlFor="p-name" className="block text-sm font-semibold text-fg">Name</label>
        <input id="p-name" maxLength={60} value={form.name} onChange={set("name")} className={field} />
      </div>
      <div>
        <label htmlFor="p-headline" className="block text-sm font-semibold text-fg">Headline</label>
        <input id="p-headline" maxLength={80} placeholder="GHL VA for real estate teams" value={form.headline} onChange={set("headline")} className={field} />
      </div>
      <div>
        <label htmlFor="p-bio" className="block text-sm font-semibold text-fg">About you</label>
        <textarea id="p-bio" rows={4} maxLength={500} value={form.bio} onChange={set("bio")} className={field} />
      </div>
      <div>
        <label htmlFor="p-web" className="block text-sm font-semibold text-fg">Website</label>
        <input id="p-web" type="url" placeholder="https://" maxLength={200} value={form.website} onChange={set("website")} className={field} />
      </div>
      <div>
        <label htmlFor="p-tags" className="block text-sm font-semibold text-fg">Skills (up to 5, separated by commas)</label>
        <input id="p-tags" value={form.tags} onChange={set("tags")} className={field} />
      </div>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-fg">Helping others</legend>
        <label className="flex items-center gap-2 text-sm text-fg-soft">
          <input type="checkbox" checked={form.mentor} onChange={(e) => setForm((f) => ({ ...f, mentor: e.target.checked }))} />
          I'm open to mentoring. Members can ask me, and the request comes by email.
        </label>
        <label className="flex items-center gap-2 text-sm text-fg-soft">
          <input type="checkbox" checked={form.buddy} onChange={(e) => setForm((f) => ({ ...f, buddy: e.target.checked }))} />
          I'll be a welcome buddy and say hello to new members.
        </label>
      </fieldset>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      {status && <p className="text-sm text-fg-soft" role="status">{status}</p>}
      <button type="submit" className="rounded-full bg-accent px-5 py-2 text-sm font-semibold text-on-accent hover:brightness-110">Save profile</button>
    </form>
  );
}
