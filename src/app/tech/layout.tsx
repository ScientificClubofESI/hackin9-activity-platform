import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TechShell } from "@/components/shells";
import {
  ORGANIZER_KIND_STORAGE_KEY,
  ORGANIZER_STORAGE_KEY,
} from "@/components/tech/OrganizerContext";
import { validateFreeOrganizerName } from "@/lib/activities/organizerValidation";
import { getCachedOrganizers } from "@/lib/activities/organizersCache";
import { getSession } from "@/lib/auth/session";
import { getConfig } from "@/lib/config/loader";
import { getEvaluationClientConfig } from "@/lib/evaluations/service";

export const dynamic = "force-dynamic";

export default async function TechLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/");
  }
  if (session.role !== "tech") {
    redirect("/team");
  }

  const config = getConfig();
  const [organizers, cookieStore] = await Promise.all([
    getCachedOrganizers(),
    cookies(),
  ]);
  const rawCookie = cookieStore.get(ORGANIZER_STORAGE_KEY)?.value ?? "";
  const rawKindCookie =
    cookieStore.get(ORGANIZER_KIND_STORAGE_KEY)?.value ?? "";
  const decodedCookie = rawCookie ? decodeURIComponent(rawCookie) : "";
  const freeCheck =
    rawKindCookie === "other" && decodedCookie
      ? validateFreeOrganizerName(decodedCookie)
      : null;
  const initialOrganizerKind =
    freeCheck?.ok === true ? ("other" as const) : ("listed" as const);
  const initialOrganizer =
    initialOrganizerKind === "other" && freeCheck?.ok
      ? freeCheck.normalized
      : organizers.includes(decodedCookie)
        ? decodedCookie
        : "";

  return (
    <TechShell
      roleLabel={config.settings.labels.technical_team}
      organizers={organizers}
      initialOrganizer={initialOrganizer}
      initialOrganizerKind={initialOrganizerKind}
      evaluationEnabled={getEvaluationClientConfig().enabled}
    >
      {children}
    </TechShell>
  );
}
