/**
 * Messages to clients: audiences, templates and {placeholder} rendering.
 * Pure (no DB). Templates are Spanish because clients read them.
 */

export type AudienceType = "client" | "all" | "status" | "session" | "day" | "low_credits" | "inactive";
export type Channel = "whatsapp_link" | "whatsapp_api" | "email" | "in_app";

export const AUDIENCES: AudienceType[] = ["session", "day", "client", "all", "status", "low_credits", "inactive"];

/** Placeholders a message can use. Session ones only exist for session/day audiences. */
export const PLACEHOLDERS = [
  "nombre",
  "nombre_completo",
  "clase",
  "fecha",
  "hora",
  "lugar",
  "clases_restantes",
  "negocio",
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];
/** Internal helpers used by automatic reminders (not offered in the composer). */
export type InternalPlaceholder = "en_lugar" | "clases_restantes_txt";
export type MessageVars = Partial<Record<Placeholder | InternalPlaceholder, string>>;

export const SESSION_PLACEHOLDERS: Placeholder[] = ["clase", "fecha", "hora", "lugar"];

export interface MessageTemplate {
  id: string;
  label: string; // admin-facing (English)
  body: string; // client-facing (Spanish)
  audience?: AudienceType; // suggested audience
}

export const TEMPLATES: MessageTemplate[] = [
  {
    id: "class_cancelled",
    label: "Class cancelled",
    audience: "session",
    body: "¡Hola {nombre}! Te aviso que la clase de {clase} del {fecha} a las {hora} queda cancelada. No se te descuenta la clase. Perdón por el aviso y nos vemos en la próxima 💪",
  },
  {
    id: "class_moved",
    label: "Class time changed",
    audience: "session",
    body: "¡Hola {nombre}! Cambio de horario: la clase de {clase} del {fecha} pasa a las {hora} en {lugar}. Si no podés, avisame y te reacomodo.",
  },
  {
    id: "class_reminder",
    label: "Class reminder",
    audience: "session",
    body: "¡Hola {nombre}! Te recuerdo tu clase de {clase} el {fecha} a las {hora} en {lugar}. ¡Te espero!",
  },
  {
    id: "location_change",
    label: "Location changed",
    audience: "session",
    body: "¡Hola {nombre}! La clase del {fecha} a las {hora} se hace en {lugar}. ¡Nos vemos ahí!",
  },
  {
    id: "weather",
    label: "Weather (rain)",
    audience: "day",
    body: "¡Hola {nombre}! Por la lluvia, hoy las clases se pasan a {lugar}. Mismo horario ({hora}). ¡Te espero!",
  },
  {
    id: "low_credits",
    label: "Few classes left",
    audience: "low_credits",
    body: "¡Hola {nombre}! Te quedan {clases_restantes} clases en tu pack. ¿Querés que te renueve para no cortar el ritmo?",
  },
  {
    id: "miss_you",
    label: "We miss you",
    audience: "inactive",
    body: "¡Hola {nombre}! Hace unos días que no te veo, ¿todo bien? ¿Agendamos tu próxima clase?",
  },
  {
    id: "holiday",
    label: "Holiday / closed",
    audience: "all",
    body: "¡Hola {nombre}! Te aviso que el {fecha} no hay clases en {negocio}. Retomamos con el horario normal al día siguiente.",
  },
  { id: "free", label: "Write your own", body: "¡Hola {nombre}! " },
];

/** Replace {placeholders}. Unknown or missing ones become "". Case-insensitive, tolerates spaces: { nombre }. */
export function renderTemplate(template: string, vars: MessageVars): string {
  return template
    .replace(/\{\s*([a-z_]+)\s*\}/gi, (_, key: string) => {
      const k = key.toLowerCase() as keyof MessageVars;
      return vars[k] ?? "";
    })
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Placeholders used in a template. */
export function usedPlaceholders(template: string): string[] {
  return [...new Set([...template.matchAll(/\{\s*([a-z_]+)\s*\}/gi)].map((m) => m[1].toLowerCase()))];
}

/** Which placeholders in this template won't have a value for this audience (warn before sending). */
export function missingPlaceholders(template: string, audience: AudienceType): string[] {
  const used = usedPlaceholders(template);
  const unknown = used.filter((u) => !(PLACEHOLDERS as readonly string[]).includes(u));
  const sessionOnly =
    audience === "session" || audience === "day"
      ? []
      : used.filter((u) => (SESSION_PLACEHOLDERS as string[]).includes(u));
  return [...unknown, ...sessionOnly];
}

export function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] ?? fullName;
}
