/** A member's avatar, or their initials when they haven't added one. */
export default function Avatar({ code, version, name, size = 36 }: { code: string; version: number; name: string; size?: number }) {
  const style = { width: size, height: size };
  if (version > 0) {
    return <img src={`/api/community?action=avatar&code=${code}&v=${version}`} alt="" style={style} className="shrink-0 rounded-full object-cover" />;
  }
  const initials = name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase() || "?";
  return (
    <span aria-hidden style={{ ...style, fontSize: size * 0.38 }} className="grid shrink-0 place-items-center rounded-full bg-accent/15 font-semibold text-accent-deep">
      {initials}
    </span>
  );
}

/** Shown beside the name of a Supporter (a confirmed donation in the last year). */
export function ProBadge() {
  return <span className="ml-1 inline-block rounded-full bg-accent px-1.5 align-middle text-[10px] font-bold uppercase tracking-wide text-on-accent">Supporter</span>;
}
