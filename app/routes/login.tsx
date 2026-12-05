/** Admin login: email + password. */
import { env } from "cloudflare:workers";
import { data, Form, redirect, useNavigation } from "react-router";
import { checkLogin, createSession, loginConfigured, requireAdmin, safeNext, sessionCookie, type AuthEnv } from "~/lib/auth.server";
import { clearLoginFailures, loginBlocked, recordLoginFailure } from "~/lib/db/login";
import { db } from "~/lib/env.server";
import { t } from "~/lib/i18n";
import type { Route } from "./+types/login";

export const meta = () => [{ title: `${t.login.title} - Ltrainer` }, { name: "robots", content: "noindex" }];

const authEnv = () => env as unknown as AuthEnv;
const clientIp = (r: Request) => r.headers.get("CF-Connecting-IP") ?? "unknown";

export async function loader({ request }: Route.LoaderArgs) {
  const next = safeNext(new URL(request.url).searchParams.get("next"));
  if ((await requireAdmin(request, authEnv())).ok) throw redirect(next);
  return { configured: loginConfigured(authEnv()), next };
}

export async function action({ request }: Route.ActionArgs) {
  const fd = await request.formData();
  const email = String(fd.get("email") ?? "").slice(0, 200);
  const password = String(fd.get("password") ?? "").slice(0, 200);
  const next = safeNext(String(fd.get("next") ?? ""));
  const database = db();
  const ip = clientIp(request);
  if (await loginBlocked(database, ip)) return data({ error: t.login.blocked, email }, { status: 429 });
  if (!(await checkLogin(authEnv(), email, password))) {
    await recordLoginFailure(database, ip);
    return data({ error: t.login.wrong, email }, { status: 401 });
  }
  await clearLoginFailures(database, ip);
  return redirect(next, { headers: { "Set-Cookie": sessionCookie(await createSession(authEnv())) } });
}

export default function Login({ loaderData: d, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-6 pb-24">
      <p className="label">Ltrainer</p>
      <h1 className="mt-1 mb-8 text-4xl font-semibold">{t.login.title}</h1>
      {!d.configured ? (
        <p className="rounded-md bg-panel p-4 text-sm text-soft">{t.login.notSetUp}</p>
      ) : (
        <Form method="post" className="space-y-4">
          <input type="hidden" name="next" value={d.next} />
          {actionData?.error && (
            <p role="alert" className="rounded-md border border-bad/40 px-3 py-2 text-sm text-bad">
              {actionData.error}
            </p>
          )}
          <label className="block">
            <span className="label mb-1.5 block">{t.login.email}</span>
            <input
              name="email"
              type="email"
              autoComplete="username"
              inputMode="email"
              autoCapitalize="none"
              required
              className="field"
              defaultValue={actionData?.email ?? ""}
            />
          </label>
          <label className="block">
            <span className="label mb-1.5 block">{t.login.password}</span>
            <input name="password" type="password" autoComplete="current-password" required className="field" />
          </label>
          <button className="btn btn-primary w-full" disabled={busy}>
            {busy ? "..." : t.login.submit}
          </button>
        </Form>
      )}
    </main>
  );
}
