import { redirect } from "react-router";
import { clearSessionCookie } from "~/lib/auth.server";

export function loader() {
  return redirect("/login");
}

export function action() {
  return redirect("/login", { headers: { "Set-Cookie": clearSessionCookie() } });
}
