import { data, Form, Link } from "react-router";
import { Check, Empty, Field, PageHeader, Panel, Pill, Section, SubmitButton, TypeBar } from "~/components/ui";
import { listClients } from "~/lib/db/clients";
import { generateUpcoming } from "~/lib/db/jobs";
import { clearFutureRuleSessions, listRules, listSessionTypes, upsertRule, upsertSessionType } from "~/lib/db/sessions";
import { db, redirectOk } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import { formatLocalDate, todayLocal } from "~/lib/time";
import { parseForm, ruleSchema, sessionTypeSchema } from "~/lib/validation";
import type { Route } from "./+types/schedule";

export const meta = () => [{ title: `${t.schedule.title} · Ltrainer` }];

export async function loader({ request }: Route.LoaderArgs) {
  const database = db();
  const url = new URL(request.url);
  const [types, rules, clients] = await Promise.all([
    listSessionTypes(database),
    listRules(database),
    listClients(database, { status: "all" }),
  ]);
  return {
    types,
    rules,
    clients: clients.filter((c) => c.status !== "archived").map((c) => ({ id: c.id, full_name: c.full_name })),
    editType: url.searchParams.get("type"),
    editRule: url.searchParams.get("rule"),
    today: todayLocal(),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const database = db();
  const fd = await request.formData();
  const intent = fd.get("intent");
  const id = (fd.get("id") as string) || null;
  if (intent === "type") {
    const p = parseForm(sessionTypeSchema, fd);
    if (!p.ok) return data({ form: "type", id, errors: p.errors }, { status: 400 });
    await upsertSessionType(database, id, p.data);
    return redirectOk("/admin/schedule", t.common.saved);
  }
  if (intent === "rule") {
    const p = parseForm(ruleSchema, fd);
    if (!p.ok) return data({ form: "rule", id, errors: p.errors }, { status: 400 });
    const ruleId = await upsertRule(database, id, p.data);
    if (id) await clearFutureRuleSessions(database, ruleId, new Date().toISOString());
    const r = await generateUpcoming(database);
    return redirectOk("/admin/schedule", `${t.schedule.ruleSaved} ${t.calendar.generated(r.created, r.autoBooked, r.notBooked)}`);
  }
  return data({ form: null, id: null, errors: { _: t.errors.invalid } }, { status: 400 });
}

export default function Schedule({ loaderData: d, actionData }: Route.ComponentProps) {
  const errFor = (form: string, id: string | null) =>
    actionData && actionData.form === form && (actionData.id ?? null) === id ? (actionData.errors as Record<string, string>) : {};
  const editingType = d.types.find((x) => x.id === d.editType) ?? null;
  const editingRule = d.rules.find((x) => x.id === d.editRule) ?? null;

  return (
    <>
      <PageHeader back="/admin/calendar" title={t.schedule.title} />
      <p className="-mt-2 mb-6 text-sm text-mute">{t.schedule.help}</p>

      <Section title={t.schedule.rules}>
        {d.rules.length === 0 ? (
          <Empty>—</Empty>
        ) : (
          <Panel>
            {d.rules.map((r) => (
              <Link key={r.id} to={`?rule=${r.id}#rule-form`} className={`flex min-h-[56px] items-center gap-3 px-4 py-3 ${r.active ? "" : "opacity-50"}`}>
                <TypeBar color={r.color} />
                <span className="w-12 text-sm font-semibold text-mute">{t.weekdays[r.weekday].slice(0, 3)}</span>
                <span className="num w-14 text-lg font-semibold text-chalk">{r.start_time}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-chalk">{r.type_name}</span>
                  <span className="block truncate text-xs text-mute">
                    {[r.location, r.client_name, `${t.session.capacity} ${r.capacity}`, r.valid_until ? `${t.common.until} ${formatLocalDate(r.valid_until)}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {!r.active && <Pill>{t.common.inactive}</Pill>}
              </Link>
            ))}
          </Panel>
        )}
      </Section>

      <Section title={editingRule ? t.schedule.editRule : t.schedule.newRule}>
        {d.types.length === 0 ? (
          <Empty>{t.schedule.noTypes}</Empty>
        ) : (
          <RuleForm key={editingRule?.id ?? "new"} rule={editingRule} types={d.types} clients={d.clients} today={d.today} errors={errFor("rule", editingRule?.id ?? null)} />
        )}
      </Section>

      <Section title={t.schedule.types}>
        {d.types.length > 0 && (
          <Panel className="mb-3">
            {d.types.map((ty) => (
              <Link key={ty.id} to={`?type=${ty.id}#type-form`} className={`flex min-h-[52px] items-center gap-3 px-4 py-2 ${ty.active ? "" : "opacity-50"}`}>
                <TypeBar color={ty.color} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-chalk">{ty.name}</span>
                  <span className="text-xs text-mute">
                    {t.kind[ty.kind]} · {ty.duration_min} min · {t.session.capacity} {ty.default_capacity}
                  </span>
                </span>
              </Link>
            ))}
          </Panel>
        )}
        <TypeForm key={editingType?.id ?? "new"} type={editingType} errors={errFor("type", editingType?.id ?? null)} />
      </Section>
    </>
  );
}

type TypeRow = Route.ComponentProps["loaderData"]["types"][number];
type RuleRow = Route.ComponentProps["loaderData"]["rules"][number];

function TypeForm({ type, errors }: { type: TypeRow | null; errors: Record<string, string> }) {
  return (
    <Form method="post" id="type-form" className="space-y-4 rounded-md bg-panel p-4">
      <p className="label">{type ? t.common.edit : t.schedule.newType}</p>
      <input type="hidden" name="intent" value="type" />
      {type && <input type="hidden" name="id" value={type.id} />}
      <Field label={t.schedule.name} error={errors.name}>
        <input name="name" className="field" defaultValue={type?.name} required />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t.schedule.kind} error={errors.kind}>
          <select name="kind" className="field" defaultValue={type?.kind ?? "group"}>
            <option value="group">{t.kind.group}</option>
            <option value="one_on_one">{t.kind.one_on_one}</option>
          </select>
        </Field>
        <Field label={t.schedule.color} error={errors.color}>
          <input type="color" name="color" className="field !p-1" defaultValue={type?.color ?? "#7aa2ff"} />
        </Field>
        <Field label={t.schedule.duration} error={errors.duration_min}>
          <input type="number" inputMode="numeric" name="duration_min" className="field" defaultValue={type?.duration_min ?? 60} required />
        </Field>
        <Field label={t.schedule.defaultCapacity} error={errors.default_capacity}>
          <input type="number" inputMode="numeric" name="default_capacity" className="field" defaultValue={type?.default_capacity ?? 1} required />
        </Field>
      </div>
      <Check name="active" label={t.common.active} defaultChecked={type ? !!type.active : true} />
      <div className="flex gap-2">
        <SubmitButton primary>{t.common.save}</SubmitButton>
        {type && (
          <Link to="/admin/schedule" className="btn btn-quiet">
            {t.common.cancel}
          </Link>
        )}
      </div>
    </Form>
  );
}

function RuleForm({
  rule,
  types,
  clients,
  today,
  errors,
}: {
  rule: RuleRow | null;
  types: TypeRow[];
  clients: { id: string; full_name: string }[];
  today: string;
  errors: Record<string, string>;
}) {
  return (
    <Form method="post" id="rule-form" className="space-y-4 rounded-md bg-panel p-4">
      <input type="hidden" name="intent" value="rule" />
      {rule && <input type="hidden" name="id" value={rule.id} />}
      <Field label={t.session.type} error={errors.session_type_id}>
        <select
          name="session_type_id"
          className="field"
          defaultValue={rule?.session_type_id}
          onChange={(e) => {
            const ty = types.find((x) => x.id === e.target.value);
            const cap = e.currentTarget.form?.elements.namedItem("capacity") as HTMLInputElement | null;
            if (ty && cap) cap.value = String(ty.default_capacity);
          }}
        >
          {types
            .filter((ty) => ty.active || ty.id === rule?.session_type_id)
            .map((ty) => (
              <option key={ty.id} value={ty.id}>
                {ty.name} · {t.kind[ty.kind]}
              </option>
            ))}
        </select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t.schedule.weekday} error={errors.weekday}>
          <select name="weekday" className="field" defaultValue={rule?.weekday ?? 0}>
            {t.weekdays.map((w, i) => (
              <option key={w} value={i}>
                {w}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t.schedule.startTime} error={errors.start_time}>
          <input type="time" name="start_time" className="field" defaultValue={rule?.start_time ?? "07:00"} required />
        </Field>
        <Field label={t.session.capacity} error={errors.capacity}>
          <input type="number" inputMode="numeric" name="capacity" className="field" defaultValue={rule?.capacity ?? types[0]?.default_capacity ?? 1} required />
        </Field>
        <Field label={t.session.location} error={errors.location}>
          <input name="location" className="field" defaultValue={rule?.location ?? ""} />
        </Field>
        <Field label={t.schedule.validFrom} error={errors.valid_from}>
          <input type="date" name="valid_from" className="field" defaultValue={rule?.valid_from ?? today} required />
        </Field>
        <Field label={`${t.schedule.validUntil} (${t.common.optional})`} error={errors.valid_until}>
          <input type="date" name="valid_until" className="field" defaultValue={rule?.valid_until ?? ""} />
        </Field>
      </div>
      <Field label={`${t.schedule.fixedClient} (${t.common.optional})`} error={errors.client_id}>
        <select name="client_id" className="field" defaultValue={rule?.client_id ?? ""}>
          <option value="">{t.common.none}</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.full_name}
            </option>
          ))}
        </select>
      </Field>
      <Check name="active" label={t.common.active} defaultChecked={rule ? !!rule.active : true} />
      <div className="flex gap-2">
        <SubmitButton primary>{t.common.save}</SubmitButton>
        {rule && (
          <Link to="/admin/schedule" className="btn btn-quiet">
            {t.common.cancel}
          </Link>
        )}
      </div>
    </Form>
  );
}
