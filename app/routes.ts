import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("login", "routes/login.tsx", { caseSensitive: true }),
  route("logout", "routes/logout.ts", { caseSensitive: true }),
  // Public, Spanish: health declaration signed by the client via a private link.
  route("salud/:token", "routes/health-form.tsx", { caseSensitive: true }),

  // Admin (login required: checked for every request in workers/app.ts)
  // caseSensitive: "/ADMIN" must not match (the Worker gate also denies by default).
  route("admin", "routes/admin/layout.tsx", { caseSensitive: true }, [
    index("routes/admin/today.tsx"),
    route("calendar", "routes/admin/calendar.tsx"),
    route("sessions/new", "routes/admin/session-new.tsx"),
    route("sessions/:id", "routes/admin/session.tsx"),
    route("schedule", "routes/admin/schedule.tsx"),
    route("clients", "routes/admin/clients.tsx"),
    route("clients/new", "routes/admin/client-form.tsx", { id: "client-new" }),
    route("clients/import", "routes/admin/clients-import.tsx"),
    route("clients/:id", "routes/admin/client.tsx"),
    route("clients/:id/edit", "routes/admin/client-form.tsx", { id: "client-edit" }),
    route("packs/:id", "routes/admin/pack.tsx"),
    route("products", "routes/admin/products.tsx"),
    route("products/new", "routes/admin/product-form.tsx", { id: "product-new" }),
    route("products/:id", "routes/admin/product-form.tsx", { id: "product-edit" }),
    route("promotions", "routes/admin/promotions.tsx"),
    route("promotions/:id", "routes/admin/promotion-form.tsx"),
    route("credits", "routes/admin/credits.tsx"),
    route("reports", "routes/admin/reports.tsx"),
    route("messages", "routes/admin/messages.tsx"),
    route("messages/new", "routes/admin/message-new.tsx"),
    route("messages/:id", "routes/admin/message.tsx"),
    route("health/:id", "routes/admin/health.tsx"),
    route("settings", "routes/admin/settings.tsx"),
    route("actions/booking", "routes/admin/actions.booking.ts"),
    route("actions/generate", "routes/admin/actions.generate.ts"),
  ]),
] satisfies RouteConfig;
