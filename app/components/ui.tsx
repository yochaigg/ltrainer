import { Link, useNavigation, useSearchParams } from "react-router";
import { useEffect, useState, type ReactNode } from "react";
import { t } from "~/lib/i18n";

export function PageHeader({
  title,
  kicker,
  back,
  actions,
}: {
  title: ReactNode;
  kicker?: ReactNode;
  back?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-5 flex items-end justify-between gap-3 pt-5">
      <div className="min-w-0">
        {back && (
          <Link to={back} className="-ml-1 mb-2 inline-flex min-h-[44px] items-center gap-1 text-sm text-mute">
            <span aria-hidden>←</span> {t.common.back}
          </Link>
        )}
        {kicker && <p className="label">{kicker}</p>}
        <h1 className="truncate text-[1.9rem] leading-tight font-semibold">{title}</h1>
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </header>
  );
}

export function Section({
  title,
  aside,
  children,
  className = "",
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`mb-7 ${className}`}>
      {(title || aside) && (
        <div className="mb-2 flex items-center justify-between gap-2">
          {title && <h2 className="label !text-[0.6875rem]">{title}</h2>}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

/** A grouped block with hairline separators between children. */
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`hair overflow-hidden rounded-md bg-panel ${className}`}>{children}</div>;
}

export function Row({
  to,
  children,
  className = "",
}: {
  to?: string;
  children: ReactNode;
  className?: string;
}) {
  const cls = `flex min-h-[56px] items-center gap-3 px-4 py-3 ${className}`;
  if (to)
    return (
      <Link to={to} className={`${cls} active:bg-raise`}>
        {children}
      </Link>
    );
  return <div className={cls}>{children}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="rounded-md border border-dashed border-line px-4 py-6 text-center text-sm text-mute">{children}</p>;
}

export function Field({
  label,
  name,
  error,
  help,
  children,
}: {
  label: string;
  name?: string;
  error?: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <label className="block" htmlFor={name}>
      <span className="mb-1.5 block text-sm font-medium text-soft">{label}</span>
      {children}
      {help && !error && <span className="mt-1 block text-xs text-mute">{help}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-bad">{error}</span>}
    </label>
  );
}

export function Check({ name, label, defaultChecked, help }: { name: string; label: string; defaultChecked?: boolean; help?: string }) {
  return (
    <label className="flex min-h-[48px] cursor-pointer items-start gap-3 py-2">
      <input
        type="checkbox"
        name={name}
        defaultChecked={defaultChecked}
        className="mt-0.5 size-6 shrink-0 accent-[#f3f3f0]"
      />
      <span>
        <span className="block text-sm font-medium text-chalk">{label}</span>
        {help && <span className="mt-0.5 block text-xs text-mute">{help}</span>}
      </span>
    </label>
  );
}

export function SubmitButton({
  children,
  primary,
  className = "",
  name,
  value,
  confirm,
  danger,
  quiet,
}: {
  children: ReactNode;
  primary?: boolean;
  quiet?: boolean;
  className?: string;
  name?: string;
  value?: string;
  confirm?: string;
  danger?: boolean;
}) {
  const nav = useNavigation();
  const busy = nav.state === "submitting" && (!name || nav.formData?.get(name) === value);
  return (
    <button
      type="submit"
      name={name}
      value={value}
      disabled={busy}
      onClick={(e) => {
        if (confirm && !window.confirm(confirm)) e.preventDefault();
      }}
      className={`btn ${primary ? "btn-primary" : ""} ${danger ? "btn-danger" : ""} ${quiet ? "btn-quiet" : ""} ${className}`}
    >
      {busy ? "…" : children}
    </button>
  );
}

const TONE: Record<string, string> = {
  good: "text-good",
  warn: "text-warn",
  bad: "text-bad",
  mute: "text-mute",
  chalk: "text-chalk",
};
export function Pill({ tone = "mute", children }: { tone?: keyof typeof TONE; children: ReactNode }) {
  return <span className={`pill ${TONE[tone]}`}>{children}</span>;
}

export function bookingTone(status: string): keyof typeof TONE {
  switch (status) {
    case "attended":
      return "good";
    case "no_show":
    case "late_cancel":
      return "bad";
    case "cancelled":
      return "mute";
    default:
      return "chalk";
  }
}

/** One-line success message passed as ?ok=… after a redirect. */
export function Flash() {
  const [params, setParams] = useSearchParams();
  const msg = params.get("ok");
  const [show, setShow] = useState(!!msg);
  useEffect(() => {
    if (!msg) return;
    setShow(true);
    const id = setTimeout(() => {
      setShow(false);
      const p = new URLSearchParams(params);
      p.delete("ok");
      setParams(p, { replace: true, preventScrollReset: true });
    }, 3500);
    return () => clearTimeout(id);
  }, [msg]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!msg || !show) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 top-3 z-50 mx-auto max-w-md rounded-md border border-line bg-chalk px-4 py-3 text-sm font-medium text-ink md:top-5"
    >
      {msg}
    </div>
  );
}

export function FormError({ error }: { error?: string | null }) {
  if (!error) return null;
  return <p className="mb-4 rounded-md border border-[#4a2a28] px-4 py-3 text-sm text-bad">{error}</p>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0 px-4 py-3">
      <p className="label">{label}</p>
      <p className="num mt-1 truncate text-2xl font-semibold text-chalk">{value}</p>
      {sub && <p className="mt-0.5 truncate text-xs text-mute">{sub}</p>}
    </div>
  );
}

export function TypeBar({ color }: { color: string | null }) {
  return <span className="w-[3px] self-stretch rounded-full" style={{ background: color ?? "#4a4d55" }} aria-hidden />;
}

export function Segmented({ items }: { items: { to: string; label: string; active: boolean }[] }) {
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-line">
      {items.map((i) => (
        <Link
          key={i.to}
          to={i.to}
          className={`-mb-px flex min-h-[44px] items-center border-b-2 px-3 text-sm font-semibold whitespace-nowrap ${
            i.active ? "border-chalk text-chalk" : "border-transparent text-mute"
          }`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}

export function CopyButton({ text, label = t.common.copy }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          window.prompt("", text);
        }
      }}
    >
      {done ? t.common.copied : label}
    </button>
  );
}
