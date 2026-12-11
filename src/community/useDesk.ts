import { useEffect, useRef, useState } from "react";
import { ApiError, get, post } from "./api";

type Status = "loading" | "saved" | "saving" | "error";

/**
 * Load one desk document (api/_desk.ts) and save it shortly after each change.
 * Returns the data, a setter, and a status line for the page to show.
 */
export function useDesk<T extends object>(kind: string, empty: T): { data: T; set: (next: T) => void; status: Status; message: string } {
  const [data, setData] = useState<T>(empty);
  const [status, setStatus] = useState<Status>("loading");
  const [message, setMessage] = useState("");
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const pending = useRef<T | null>(null);

  const save = (next: T) => {
    pending.current = null;
    return post<{ version: number }>("desk", { kind, version: version.current, data: next });
  };

  useEffect(() => {
    get<{ data: T | null; version: number }>("desk", { kind }).then(
      (d) => {
        version.current = d.version;
        if (d.data) setData({ ...empty, ...d.data });
        setStatus("saved");
      },
      (err: Error) => {
        setStatus("error");
        setMessage(err.message);
      },
    );
    // `empty` is a fresh literal each render; the kind alone decides what to load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  function set(next: T) {
    setData(next);
    setStatus("saving");
    window.clearTimeout(timer.current);
    pending.current = next;
    timer.current = window.setTimeout(() => {
      save(next).then(
        (d) => {
          version.current = d.version;
          setStatus("saved");
          setMessage("");
        },
        (err: Error) => {
          setStatus("error");
          setMessage(err instanceof ApiError && err.status === 409 ? "Changed in another tab. Reload the page to see the latest." : err.message);
        },
      );
    }, 700);
  }

  // Leaving the page within the delay still saves the last change.
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (pending.current) void save(pending.current).catch(() => {});
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return { data, set, status, message };
}

/** "Saved" / "Saving…" / the error, for the top of each desk page. */
export function saveLabel(status: Status, message: string): string {
  if (status === "loading") return "Loading…";
  if (status === "saving") return "Saving…";
  if (status === "error") return message || "Not saved.";
  return "Saved";
}

export const newId = () => Math.random().toString(36).slice(2, 10);
