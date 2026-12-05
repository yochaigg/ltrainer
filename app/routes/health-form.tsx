/**
 * Public page (Spanish) where a client fills and signs the health declaration
 * before the trial class. Reached only through the private token link.
 */
import { useEffect, useRef, useState } from "react";
import { data, Form, useNavigation } from "react-router";
import { getDeclarationByToken, signDeclaration } from "~/lib/db/health";
import { getSettings } from "~/lib/db/settings";
import { db } from "~/lib/env.server";
import { es } from "~/lib/i18n";
import { healthSchema } from "~/lib/validation";
import type { Route } from "./+types/health-form";

const T = es.health;

export const meta = () => [{ title: T.title }, { name: "robots", content: "noindex" }];

export async function loader({ params }: Route.LoaderArgs) {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(params.token)) return { state: "notfound" as const };
  const h = await getDeclarationByToken(db(), params.token);
  if (!h) return { state: "notfound" as const };
  const settings = await getSettings(db());
  if (h.status === "signed") return { state: "signed" as const, business: settings.business_name };
  return { state: "pending" as const, name: h.full_name.split(" ")[0], fullName: h.full_name, business: settings.business_name };
}

export async function action({ request, params }: Route.ActionArgs) {
  const fd = await request.formData();
  const h = await getDeclarationByToken(db(), params.token);
  if (!h || h.status === "signed") return data({ errors: [T.already], done: false }, { status: 400 });
  const errors: string[] = [];
  const answers: Record<string, string> = {};
  for (const q of T.questions) {
    const v = fd.get(`q_${q.id}`);
    if (v !== "yes" && v !== "no") errors.push(T.errors.answerAll);
    else answers[q.id] = v;
  }
  const p = healthSchema.safeParse(Object.fromEntries([...fd.entries()].filter(([, v]) => typeof v === "string")));
  if (!p.success) {
    const paths = new Set(p.error.issues.map((i) => String(i.path[0])));
    if (paths.has("signer_name")) errors.push(T.errors.name);
    if (paths.has("signer_document")) errors.push(T.errors.document);
    if (paths.has("emergency_name") || paths.has("emergency_phone")) errors.push(T.errors.emergency);
    if (paths.has("consent")) errors.push(T.errors.consent);
    if (paths.has("signature")) errors.push(T.errors.signature);
  }
  if (errors.length || !p.success) return data({ errors: [...new Set(errors)], done: false }, { status: 400 });
  answers.emergency_name = p.data.emergency_name;
  answers.emergency_phone = p.data.emergency_phone;
  if (p.data.details) answers.details = p.data.details;
  await signDeclaration(db(), params.token, {
    answers,
    signer_name: p.data.signer_name,
    signer_document: p.data.signer_document,
    signature_png: p.data.signature,
  });
  return { errors: [] as string[], done: true };
}

export default function HealthForm({ loaderData: d, actionData }: Route.ComponentProps) {
  const nav = useNavigation();
  const [anyYes, setAnyYes] = useState(false);

  if (d.state === "notfound") return <Shell>{T.notFound}</Shell>;
  if (d.state === "signed" || actionData?.done) return <Shell big>{actionData?.done ? T.thanks : T.already}</Shell>;

  return (
    <main lang="es" className="mx-auto max-w-xl px-4 pt-8 pb-16">
      <p className="label">{d.business}</p>
      <h1 className="mt-1 text-3xl font-semibold">{T.title}</h1>
      <p className="mt-3 text-soft">{T.intro(d.name, d.business)}</p>

      <Form
        method="post"
        className="mt-8 space-y-6"
        onChange={(e) => {
          const f = e.currentTarget;
          setAnyYes(T.questions.some((q) => (f.elements.namedItem(`q_${q.id}`) as RadioNodeList | null)?.value === "yes"));
        }}
      >
        <section>
          <h2 className="label mb-2">{T.questionsTitle}</h2>
          <div className="hair overflow-hidden rounded-md bg-panel">
            {T.questions.map((q) => (
              <fieldset key={q.id} className="px-4 py-3">
                <legend className="sr-only">{q.q}</legend>
                <p className="text-sm text-chalk">{q.q}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {(["no", "yes"] as const).map((v) => (
                    <label key={v} className="btn cursor-pointer has-[:checked]:border-chalk has-[:checked]:bg-chalk has-[:checked]:text-ink">
                      <input type="radio" name={`q_${q.id}`} value={v} required className="sr-only" />
                      {v === "yes" ? T.yes : T.no}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
          {anyYes && <p className="mt-3 rounded-md border border-line p-3 text-sm text-warn">{T.warningYes}</p>}
        </section>

        <Labeled label={T.details}>
          <textarea name="details" className="field" maxLength={2000} />
        </Labeled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labeled label={T.emergencyName}>
            <input name="emergency_name" className="field" required autoComplete="off" />
          </Labeled>
          <Labeled label={T.emergencyPhone}>
            <input name="emergency_phone" type="tel" inputMode="tel" className="field" required />
          </Labeled>
          <Labeled label={T.fullName}>
            <input name="signer_name" className="field" required defaultValue={d.fullName} autoComplete="name" />
          </Labeled>
          <Labeled label={T.document}>
            <input name="signer_document" className="field" required inputMode="numeric" placeholder="1.234.567-8" />
          </Labeled>
        </div>

        <label className="flex items-start gap-3 rounded-md bg-panel p-4">
          <input type="checkbox" name="consent" required className="mt-0.5 size-6 shrink-0 accent-[#f3f3f0]" />
          <span className="text-sm text-soft">{T.consent}</span>
        </label>

        <SignaturePad />

        {actionData?.errors?.length ? (
          <ul className="space-y-1 rounded-md border border-[#4a2a28] p-3 text-sm text-bad">
            {actionData.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}

        <button type="submit" className="btn btn-primary w-full !min-h-[52px] text-base" disabled={nav.state !== "idle"}>
          {nav.state !== "idle" ? "…" : T.submit}
        </button>
      </Form>
    </main>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-soft">{label}</span>
      {children}
    </label>
  );
}

function Shell({ children, big }: { children: React.ReactNode; big?: boolean }) {
  return (
    <main lang="es" className="mx-auto max-w-xl px-6 pt-24">
      <p className={big ? "display text-3xl font-semibold" : "text-lg text-soft"}>{children}</p>
    </main>
  );
}

/** Finger/mouse signature → PNG data URL in a hidden input. */
function SignaturePad() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const drawing = useRef(false);
  const dirty = useRef(false);

  useEffect(() => {
    const c = canvas.current!;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    const h = c.clientHeight;
    c.width = w * ratio;
    c.height = h * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111214";
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const save = () => {
    if (dirty.current && input.current) input.current.value = canvas.current!.toDataURL("image/png");
  };
  const clear = () => {
    const c = canvas.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    dirty.current = false;
    if (input.current) input.current.value = "";
  };

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <span className="text-sm font-medium text-soft">{T.signHere}</span>
        <button type="button" className="btn btn-quiet !min-h-[36px] text-sm" onClick={clear}>
          {T.clear}
        </button>
      </div>
      <canvas
        ref={canvas}
        className="h-44 w-full touch-none rounded-md bg-chalk"
        onPointerDown={(e) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = canvas.current!.getContext("2d")!;
          const p = pos(e);
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const ctx = canvas.current!.getContext("2d")!;
          const p = pos(e);
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
          dirty.current = true;
        }}
        onPointerUp={() => {
          drawing.current = false;
          save();
        }}
        onPointerCancel={() => {
          drawing.current = false;
          save();
        }}
      />
      <input ref={input} type="hidden" name="signature" />
    </div>
  );
}
