-- =====================================================================
-- HackPoints (HackIn9) - schema Supabase (PostgreSQL)
-- A coller dans Supabase : SQL Editor > New query > Run
-- Les donnees de depart (equipes selon config.json teamCount, activites,
-- creneaux, offres...) viennent de config.json via `npm run import:config`.
-- Ce fichier ne cree que les tables, contraintes et vues sans borne fixe
-- sur le nombre d'equipes (supporte 11 equipes et plus).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 0. Fonction utilitaire : mise a jour automatique de updated_at
-- ---------------------------------------------------------------------
create or replace function set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- =====================================================================
-- 1. DONNEES REMPLIES PAR L'IMPORT (depuis config.json)
-- =====================================================================

-- Reglages cle/valeur : settings, access, scoring, evaluation,
-- offers.transfers, etc. (une ligne par section ou par cle)
create table settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);
create trigger trg_settings_updated before update on settings
  for each row execute function set_updated_at();

-- Equipes. Le numero est l'identifiant. Le code a 4 chiffres est stocke HACHE.
create table teams (
  number          integer primary key check (number > 0),
  name            text not null unique,
  code_hash       text not null,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now()
);

create table members (
  id          bigint generated always as identity primary key,
  team_number integer not null references teams(number) on delete cascade,
  name        text not null,
  unique (team_number, name)
);
create index idx_members_team on members(team_number);

-- Acces equipe technique : une seule ligne
create table technical_access (
  id              integer primary key default 1 check (id = 1),
  code_hash       text not null,
  failed_attempts integer not null default 0,
  locked_until    timestamptz
);

create table organizers (
  id   bigint generated always as identity primary key,
  name text not null unique
);

-- Activites : la regle de calcul est decrite par rule_type + params (JSON)
create table activities (
  id          text primary key,
  name        text not null,
  sort_order  integer not null default 0,
  rule_type   text not null check (rule_type in
                ('member_validation', 'letters_words_counter', 'ranking', 'capped_counter')),
  input_mode  text not null,
  params      jsonb not null,
  min_points  integer not null default 0,
  max_points  integer not null check (max_points >= min_points),
  status      text not null default 'open' check (status in ('open', 'finished')),
  finished_at timestamptz
);

-- Creneaux de presentation (offre "choix du creneau")
create table slots (
  number       integer primary key check (number > 0),
  start_time   time not null,
  team_number  integer unique references teams(number),
  origin       text check (origin in ('purchase', 'draw')),
  assigned_at  timestamptz,
  check ((team_number is null) = (origin is null))
);

-- Paliers de temps supplementaire (offre "temps supplementaire")
create table extra_time_tiers (
  added_seconds integer primary key check (added_seconds > 0),
  total_cost    integer not null check (total_cost > 0)
);

-- =====================================================================
-- 2. ETAT PENDANT L'EVENEMENT
-- =====================================================================

-- Etat par equipe pour une activite, avant la fin de l'activite
-- (a pitche, presente, place, lettres/mots saisis, chiffres corrects...)
create table activity_team_state (
  activity_id text    not null references activities(id) on delete cascade,
  team_number integer not null references teams(number) on delete cascade,
  status      text,
  place       integer check (place > 0),
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  primary key (activity_id, team_number)
);
create trigger trg_ats_updated before update on activity_team_state
  for each row execute function set_updated_at();

-- On-Time Check-in : validation membre par membre
create table checkin_validations (
  id           bigint generated always as identity primary key,
  activity_id  text    not null references activities(id) on delete cascade,
  team_number  integer not null references teams(number) on delete cascade,
  member_id    bigint  not null references members(id) on delete cascade,
  validated_at timestamptz not null default now(),
  validated_by text not null,
  cancelled    boolean not null default false
);
-- un membre ne peut etre valide qu'une fois (tant que la validation n'est pas annulee)
create unique index uq_checkin_member_active
  on checkin_validations(activity_id, member_id) where not cancelled;
create index idx_checkin_team on checkin_validations(activity_id, team_number);

-- Presentations : ordre de passage (via slots), temps supplementaire,
-- fenetre d'evaluation de chaque equipe
create table presentations (
  team_number      integer primary key references teams(number) on delete cascade,
  status           text not null default 'upcoming'
                     check (status in ('upcoming', 'current', 'finished')),
  window_open      boolean not null default false,
  extra_seconds    integer not null default 0 check (extra_seconds >= 0),
  extra_time_paid  integer not null default 0 check (extra_time_paid >= 0),
  opened_at        timestamptz,
  closed_at        timestamptz,
  updated_at       timestamptz not null default now(),
  check (not window_open or status = 'current')
);
-- une seule equipe "en cours" a la fois
create unique index uq_presentation_single_current
  on presentations ((true)) where status = 'current';
create trigger trg_presentations_updated before update on presentations
  for each row execute function set_updated_at();

-- ---------------------------------------------------------------------
-- Mouvements de HP : SEULE source de verite des points.
-- Le total d'une equipe est toujours calcule, jamais stocke.
-- ---------------------------------------------------------------------
create table point_movements (
  id              bigint generated always as identity primary key,
  team_number     integer not null references teams(number),
  kind            text not null check (kind in
                    ('activity', 'slot_purchase', 'time_purchase', 'transfer', 'manual')),
  points          integer not null check (points <> 0),   -- positif ou negatif
  activity_id     text references activities(id),
  label           text,                 -- libelle libre (ajout manuel "autre")
  result          jsonb not null default '{}'::jsonb,   -- lettres, mots, place, chiffres...
  rule_snapshot   jsonb,                -- regle et parametres utilises au moment du calcul
  entered_by      text not null,        -- organisateur qui a saisi
  -- transferts (deux lignes liees par le meme transfer_id)
  transfer_id     uuid,
  related_team    integer references teams(number),
  digit_position  integer check (digit_position between 1 and 4),
  -- corrections / annulations (rien n'est supprime)
  status          text not null default 'active' check (status in ('active', 'cancelled')),
  replaces_id     bigint references point_movements(id),
  cancelled_by    text,
  cancelled_at    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check (kind <> 'activity' or activity_id is not null),
  check (kind <> 'transfer' or (transfer_id is not null and related_team is not null)),
  check (kind <> 'manual' or label is not null),
  check (status <> 'cancelled' or (cancelled_by is not null and cancelled_at is not null))
);
create index idx_pm_team   on point_movements(team_number) where status = 'active';
create index idx_pm_activity on point_movements(activity_id, team_number);
create index idx_pm_transfer on point_movements(transfer_id) where transfer_id is not null;
create trigger trg_pm_updated before update on point_movements
  for each row execute function set_updated_at();

-- une seule saisie active par equipe et par activite
create unique index uq_pm_one_per_activity
  on point_movements(activity_id, team_number)
  where kind = 'activity' and status = 'active';
-- un seul achat de creneau actif par equipe
create unique index uq_pm_one_slot_purchase
  on point_movements(team_number)
  where kind = 'slot_purchase' and status = 'active';

-- Le total d'une equipe ne peut jamais devenir negatif
-- (achat sans assez de HP, annulation qui retirerait des HP deja depenses...)
create or replace function check_team_total_not_negative()
returns trigger
language plpgsql
as $$
declare
  v_total integer;
begin
  -- verrou sur l'equipe : deux saisies simultanees se mettent en file
  perform 1 from teams where number = new.team_number for update;

  select coalesce(sum(points), 0) into v_total
  from point_movements
  where team_number = new.team_number and status = 'active';

  if v_total < 0 then
    raise exception 'Total negatif interdit pour l''equipe % (total = %)', new.team_number, v_total
      using errcode = 'check_violation';
  end if;
  return null;
end;
$$;

-- Trigger "differe" : la verification se fait a la fin de la transaction, ce qui
-- permet a une correction (annuler l'ancienne ligne + creer la nouvelle) de
-- passer si le total FINAL est positif.
create constraint trigger trg_pm_non_negative
  after insert or update of points, status on point_movements
  deferrable initially deferred
  for each row execute function check_team_total_not_negative();

-- =====================================================================
-- 3. EVALUATION ANONYME
-- Aucune colonne ne permet d'identifier l'auteur (ni IP, ni appareil,
-- ni session d'equipe).
-- =====================================================================
create table evaluations (
  id            uuid primary key default gen_random_uuid(),
  team_number   integer not null references teams(number),
  score         integer not null check (score between 1 and 5),
  justification text not null check (char_length(btrim(justification)) > 0),
  hidden        boolean not null default false,   -- masque a l'affichage, jamais supprime
  created_at    timestamptz not null default now()
);
create index idx_evaluations_team on evaluations(team_number);

-- =====================================================================
-- 4. ETAT D'EXECUTION DES ACHATS (valeurs de depart, modifiees par l'appli)
-- =====================================================================
insert into settings (key, value) values
  ('slot_purchases_status', '"open"'),
  ('time_purchases_status', '"open"'),
  ('slot_draw_done',        'false')
on conflict (key) do nothing;

-- =====================================================================
-- 5. VUES
-- =====================================================================

-- Total et rang de chaque equipe (les egalites partagent le meme rang)
create or replace view team_totals as
select
  t.number as team_number,
  t.name,
  coalesce(sum(m.points) filter (where m.status = 'active'), 0)::integer as total,
  rank() over (
    order by coalesce(sum(m.points) filter (where m.status = 'active'), 0) desc
  ) as rank
from teams t
left join point_movements m on m.team_number = t.number
group by t.number, t.name;

-- Historique lisible d'une equipe (mouvements actifs et annules)
create or replace view team_history as
select
  m.id, m.team_number, m.kind, m.points, m.status,
  coalesce(a.name, m.label,
           case m.kind
             when 'slot_purchase' then 'Achat de creneau'
             when 'time_purchase' then 'Temps supplementaire'
             when 'transfer'      then 'Echange de HP'
           end) as title,
  m.result, m.entered_by, m.created_at, m.cancelled_by, m.cancelled_at
from point_movements m
left join activities a on a.id = m.activity_id;

-- =====================================================================
-- 6. SECURITE
-- La connexion se fait par code a 4 chiffres (pas par Supabase Auth).
-- Le navigateur ne parle donc JAMAIS directement a la base :
--   - RLS activee sur toutes les tables, sans aucune policy = acces refuse
--     pour les roles anon et authenticated ;
--   - seul le serveur (cle service_role, jamais envoyee au navigateur)
--     lit et ecrit, apres avoir verifie le code et le role.
-- =====================================================================
alter table settings            enable row level security;
alter table teams               enable row level security;
alter table members             enable row level security;
alter table technical_access    enable row level security;
alter table organizers          enable row level security;
alter table activities          enable row level security;
alter table slots               enable row level security;
alter table extra_time_tiers    enable row level security;
alter table activity_team_state enable row level security;
alter table checkin_validations enable row level security;
alter table presentations       enable row level security;
alter table point_movements     enable row level security;
alter table evaluations         enable row level security;

revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on team_totals, team_history from anon, authenticated;