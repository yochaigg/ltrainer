import { NavLink, Outlet, useLocation } from "react-router";
import { Flash } from "~/components/ui";
import { t } from "~/lib/i18n";

const I = {
  today: <path d="M4 12h4l3-7 4 14 3-7h2" />,
  calendar: (
    <>
      <rect x="4" y="5" width="16" height="15" rx="1.5" />
      <path d="M4 10h16M9 3v4M15 3v4" />
    </>
  ),
  clients: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20c.8-3.8 3.6-6 7-6s6.2 2.2 7 6" />
    </>
  ),
  messages: (
    <>
      <path d="M4 6h16v10H9l-5 4z" />
    </>
  ),
  products: (
    <>
      <path d="M4 8l8-4 8 4-8 4-8-4z" />
      <path d="M4 12l8 4 8-4M4 16l8 4 8-4" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
};

const TABS = [
  { to: "/admin", label: t.nav.today, icon: I.today, match: (p: string) => p === "/admin" },
  {
    to: "/admin/calendar",
    label: t.nav.calendar,
    icon: I.calendar,
    match: (p: string) => /^\/admin\/(calendar|sessions|schedule)/.test(p),
  },
  {
    to: "/admin/clients",
    label: t.nav.clients,
    icon: I.clients,
    match: (p: string) => /^\/admin\/(clients|packs|health)/.test(p),
  },
  {
    to: "/admin/messages",
    label: t.nav.messages,
    icon: I.messages,
    match: (p: string) => p.startsWith("/admin/messages"),
  },
  {
    to: "/admin/products",
    label: t.nav.products,
    icon: I.products,
    match: (p: string) => /^\/admin\/(products|promotions|credits)/.test(p),
  },
  { to: "/admin/settings", label: t.nav.settings, icon: I.settings, match: (p: string) => p.startsWith("/admin/settings") },
];

function Icon({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" className="size-[22px]" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export default function AdminLayout() {
  const { pathname } = useLocation();
  return (
    <div className="md:flex">
      {/* Desktop rail */}
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-line px-3 py-6 md:flex">
        <p className="display mb-8 px-3 text-xl font-bold">
          L<span className="text-mute">trainer</span>
        </p>
        <nav className="flex flex-col gap-1">
          {TABS.map((tab) => {
            const on = tab.match(pathname);
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                className={`flex min-h-[44px] items-center gap-3 rounded-md px-3 text-sm font-semibold ${
                  on ? "bg-panel text-chalk" : "text-mute hover:text-soft"
                }`}
              >
                <Icon>{tab.icon}</Icon>
                {tab.label}
              </NavLink>
            );
          })}
        </nav>
      </aside>

      <main className="safe-bottom mx-auto w-full max-w-3xl px-4 md:px-8">
        <Flash />
        <Outlet />
      </main>

      {/* Mobile tab bar */}
      <nav
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-6 border-t border-line bg-ink/95 backdrop-blur md:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        {TABS.map((tab) => {
          const on = tab.match(pathname);
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              className={`relative flex min-h-[60px] min-w-0 flex-col items-center justify-center gap-1 text-[0.625rem] font-semibold ${
                on ? "text-chalk" : "text-mute"
              }`}
            >
              {on && <span className="absolute top-0 h-[2px] w-8 bg-chalk" />}
              <Icon>{tab.icon}</Icon>
              {tab.label}
            </NavLink>
          );
        })}
      </nav>
    </div>
  );
}
