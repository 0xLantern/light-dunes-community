import { useEffect, useRef, useState } from "react";
import { Bell } from "lucide-react";
import { get, post, type Notification } from "./api";
import { go } from "./router";

/** The bell in the top bar: unread count, and the list once opened. */
export default function Notifications() {
  const [items, setItems] = useState<Notification[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Due event reminders land in the list first, so this same read shows them.
    Promise.all([post("event-remind", {}), post("prayer-remind-check", {})]).catch(() => {}).then(() => get<{ items: Notification[]; unread: number }>("notifications")).then((d) => {
      setItems(d.items);
      setUnread(d.unread);
    }, () => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  function toggle() {
    setOpen((o) => !o);
    if (!open && unread) {
      setUnread(0);
      void post("notifications-read", {}).catch(() => {});
    }
  }

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={toggle} aria-expanded={open} aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"} className="relative grid size-9 place-items-center rounded-full border border-line bg-panel text-fg-soft hover:text-fg">
        <Bell size={17} aria-hidden />
        {unread > 0 && <span className="absolute -right-1 -top-1 grid min-w-[18px] place-items-center rounded-full bg-accent px-1 text-[11px] font-bold text-on-accent">{unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 max-w-[90vw] rounded-card border border-line bg-panel p-2 shadow-card">
          {items.length === 0 ? (
            <p className="p-3 text-sm text-fg-faint">Nothing yet.</p>
          ) : (
            <ul className="max-h-96 overflow-auto">
              {items.map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => { setOpen(false); go(n.href); }} className="w-full rounded-lg px-3 py-2 text-left text-sm text-fg-soft hover:bg-canvas-sunk/60">
                    <span className="block">{n.text}</span>
                    <span className="text-xs text-fg-faint">{new Date(n.at).toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
