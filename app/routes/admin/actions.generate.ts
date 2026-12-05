import { data } from "react-router";
import { generateUpcoming } from "~/lib/db/jobs";
import { expirePacks } from "~/lib/db/clientProducts";
import { db, redirectOk } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import type { Route } from "./+types/actions.generate";

export async function loader() {
  throw data("Method not allowed", { status: 405 });
}

/** "Generate now" button: same work as the nightly cron. */
export async function action({ request }: Route.ActionArgs) {
  const fd = await request.formData();
  const back = String(fd.get("back") ?? "/admin/calendar");
  await expirePacks(db());
  const r = await generateUpcoming(db());
  return redirectOk(back.startsWith("/admin") ? back : "/admin/calendar", t.calendar.generated(r.created, r.autoBooked, r.notBooked));
}
