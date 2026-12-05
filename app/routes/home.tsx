import { redirect } from "react-router";

// Phase 2 will put the Spanish client app here. For now, go to the admin.
export function loader() {
  return redirect("/admin");
}
