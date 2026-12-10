-- =====================================================================
-- HackPoints (HackIn9) — Scale existing database from 8 to 11 teams
-- Run manually in Supabase SQL Editor. Idempotent & safe on live data.
-- Preserves existing Teams 1..8, their names, secret codes, members,
-- slot purchases/draws, evaluations, and all HP point_movements.
-- =====================================================================

BEGIN;

-- 1. Add Teams 9, 10, 11 with default placeholder names, unset secret codes
--    ('UNSET' never validates against bcrypt until `npm run import:config`
--    writes the hashed codes from config.json), and 0 HP (no point_movements).
INSERT INTO teams (number, name, code_hash)
VALUES
  (9,  'Team 9',  'UNSET'),
  (10, 'Team 10', 'UNSET'),
  (11, 'Team 11', 'UNSET')
ON CONFLICT (number) DO NOTHING;

-- 2. Seed default presentation rows for Teams 9, 10, 11 without touching 1..8.
INSERT INTO presentations (team_number)
SELECT t.number
FROM teams t
WHERE t.number BETWEEN 9 AND 11
ON CONFLICT (team_number) DO NOTHING;

-- 3. Add presentation slots 9..11 matching the 12-minute slot cadence.
INSERT INTO slots (number, start_time)
VALUES
  (9,  '11:36'::time),
  (10, '11:48'::time),
  (11, '12:00'::time)
ON CONFLICT (number) DO NOTHING;

-- 4. Update Secret Card Deduction max_points:
--    (11 - 1) = 10 target teams x 8 HP cap per target = 80 HP (max 40 digits).
UPDATE activities
SET max_points = 80
WHERE id = 'secret_card_deduction'
  AND max_points <> 80;

-- 5. Update config:scoring.expected_max_total (15 + 20 + 34 + 15 + 80 = 164) if present.
UPDATE settings
SET value = jsonb_set(value, '{expected_max_total}', '164'::jsonb, true)
WHERE key = 'config:scoring'
  AND COALESCE((value->>'expected_max_total')::integer, 0) <> 164;

COMMIT;
