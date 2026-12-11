import { useEffect, useState } from "react";
import { get, type Me } from "./api";
import SignIn from "./SignIn";
import Shell from "./Shell";

/** Signed in: the workspace. Signed out, or the session ran out: the sign-in form. */
export default function App() {
  // undefined while loading, null when signed out.
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  useEffect(() => {
    get<{ member: Me | null }>("me").then((d) => setMe(d.member), () => setMe(null));
    const out = () => setMe(null);
    window.addEventListener("community:signed-out", out);
    return () => window.removeEventListener("community:signed-out", out);
  }, []);
  if (me === undefined) return <p className="p-6 text-sm text-fg-faint" role="status">Loading…</p>;
  return me ? <Shell me={me} /> : <SignIn />;
}
