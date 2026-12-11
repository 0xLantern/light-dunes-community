import { useEffect, useState } from "react";

/** The current path, kept in step with back/forward. */
export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname.replace(/\/+$/, "") || "/");
  useEffect(() => {
    const on = () => setPath(window.location.pathname.replace(/\/+$/, "") || "/");
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return path;
}

/** Move within the workspace without a page load; anything else loads normally. */
export function go(path: string): void {
  if (!path.startsWith("/workspace")) {
    window.location.href = path;
    return;
  }
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}
