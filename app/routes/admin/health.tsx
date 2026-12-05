import { data } from "react-router";
import { healthUrl } from "~/components/booking";
import { CopyButton, PageHeader, Panel, Pill, Section } from "~/components/ui";
import { getDeclaration } from "~/lib/db/health";
import { getSettings } from "~/lib/db/settings";
import { db, publicBase } from "~/lib/env.server";
import { es, t } from "~/lib/i18n";
import { formatDateTime } from "~/lib/time";
import type { Route } from "./+types/health";

export const meta = () => [{ title: `${t.health.title} · Ltrainer` }];

export async function loader({ params, request }: Route.LoaderArgs) {
  const h = await getDeclaration(db(), params.id);
  if (!h) throw data(t.common.notFound, { status: 404 });
  const settings = await getSettings(db());
  return { h, link: healthUrl(publicBase(request, settings.public_base_url), h.token) };
}

export default function HealthView({ loaderData: { h, link } }: Route.ComponentProps) {
  const answers = h.answers_json ? (JSON.parse(h.answers_json) as Record<string, string>) : {};
  return (
    <>
      <PageHeader back={`/admin/clients/${h.client_id}`} kicker={h.full_name} title={t.health.title} />
      {h.status !== "signed" ? (
        <div className="space-y-3">
          <Pill tone="bad">{t.health.pending}</Pill>
          <p className="text-sm break-all text-mute">{link}</p>
          <CopyButton text={link} />
        </div>
      ) : (
        <>
          <Panel className="mb-6">
            <div className="px-4 py-3 text-sm">
              <p className="label">{t.health.signer}</p>
              <p className="text-chalk">
                {h.signer_name} · {t.health.document} {h.signer_document}
              </p>
              <p className="text-mute">
                {t.health.signedOn} {formatDateTime(h.signed_at!)}
              </p>
            </div>
            {answers.emergency_name && (
              <div className="px-4 py-3 text-sm">
                <p className="label">{es.health.emergencyName}</p>
                <p className="text-chalk">
                  {answers.emergency_name} · {answers.emergency_phone}
                </p>
              </div>
            )}
          </Panel>
          <Section title={t.health.answers}>
            <Panel>
              {es.health.questions.map((q) => (
                <div key={q.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                  <span className="flex-1 text-soft">{q.q}</span>
                  <span className={`font-semibold ${answers[q.id] === "yes" ? "text-warn" : "text-mute"}`}>
                    {answers[q.id] === "yes" ? es.health.yes : es.health.no}
                  </span>
                </div>
              ))}
              {answers.details && <p className="px-4 py-3 text-sm whitespace-pre-wrap text-chalk">{answers.details}</p>}
            </Panel>
          </Section>
          {h.signature_png && (
            <Section title={t.health.signature}>
              <img src={h.signature_png} alt={t.health.signature} className="w-full max-w-md rounded-md bg-chalk p-2" />
            </Section>
          )}
        </>
      )}
    </>
  );
}
