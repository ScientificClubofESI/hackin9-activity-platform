import { createClient } from "@supabase/supabase-js";
import { Client } from "pg";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const publishable = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const secret = process.env.SUPABASE_SECRET_KEY!;

const tables = [
    "settings", "teams", "members", "technical_access", "organizers",
    "activities", "slots", "extra_time_tiers", "activity_team_state",
    "checkin_validations", "presentations", "point_movements", "evaluations",
    "team_totals", "team_history",
];

async function main() {
    const admin = createClient(url, secret);
    console.log("== Clé secrète (serveur) ==");
    for (const t of tables) {
        const { count, error } = await admin.from(t).select("*", { count: "exact", head: true });
        console.log(error ? `ECHEC  ${t}: ${error.message}` : `OK     ${t}: ${count} ligne(s)`);
    }

    console.log("\n== Clé publishable (navigateur), doit être REFUSÉE ==");
    const anon = createClient(url, publishable);
    const { data, error } = await anon.from("teams").select("number").limit(1);
    console.log(error ? `OK  accès refusé: ${error.message}` : `ATTENTION, lecture possible: ${JSON.stringify(data)}`);

    console.log("\n== DATABASE_URL (Postgres direct) ==");
    const pg = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await pg.connect();
    const r = await pg.query("select count(*)::int as n from information_schema.tables where table_schema='public'");
    console.log(`OK  ${r.rows[0].n} objets dans le schéma public`);
    await pg.end();
}
main().catch((e) => { console.error("ERREUR:", e.message); process.exit(1); });