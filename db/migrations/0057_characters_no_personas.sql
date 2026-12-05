-- FR-27 room characters: personas removed (founder 2026-12-05). Fixed persona
-- briefs constrained the characters' reactions, so every character now writes
-- from one shared directive in code (lib/characterCast.ts characterDirective)
-- and stays distinct by staying consistent with its own earlier messages.
--
-- Drops the per-character persona brief and clears the persona-style profile
-- about lines. The "Arseradio character" disclosure on profile and popover is
-- unaffected (it comes from profiles.is_character, not the about line).

alter table public.characters drop column if exists voice;

update public.profiles
   set about = null
 where is_character;
