import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { ActivityDetailServer } from "@/components/tech/ActivityDetailServer";
import { Alert, Card } from "@/components/ui";
import { UI_TEXT } from "@/lib/i18n";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Find the Word",
};

/**
 * Direct route for `/tech/activities/find_the_word` (which takes Next.js App Router
 * precedence over `[id]/page.tsx`). Renders ActivityDetailServer directly when the
 * activity ID is `"find_the_word"` to avoid an infinite self-redirect loop, and only
 * redirects if the letters_words_counter activity has a different ID.
 */
export default async function FindTheWordPage() {
  const admin = getSupabaseAdminClient();
  const { data, error } = await admin
    .from("activities")
    .select("id")
    .eq("rule_type", "letters_words_counter")
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    return (
      <Card>
        <div className="space-y-4">
          <Alert variant="error">{UI_TEXT.common.unexpectedError}</Alert>
          <div>
            <Link
              href="/tech/activities"
              className="inline-flex min-h-10 items-center gap-2 rounded-[var(--radius-pill)] border border-[var(--color-border-strong)] bg-[var(--color-surface-dark)] px-4 py-2 text-[var(--text-xs)] font-bold text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{UI_TEXT.common.back}</span>
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  if (!data) {
    redirect("/tech/activities");
  }

  if (data.id !== "find_the_word") {
    redirect(`/tech/activities/${encodeURIComponent(data.id)}`);
  }

  return <ActivityDetailServer id={data.id} />;
}
