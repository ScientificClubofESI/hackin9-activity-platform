import { redirect } from "next/navigation";
import { getSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function FindTheWordAliasPage() {
  const admin = getSupabaseAdminClient();
  const { data } = await admin
    .from("activities")
    .select("id")
    .eq("rule_type", "letters_words_counter")
    .order("sort_order", { ascending: true })
    .limit(1)
    .maybeSingle();

  redirect(data ? `/tech/activities/${data.id}` : "/tech/activities");
}
