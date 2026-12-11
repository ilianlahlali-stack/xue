@AGENTS.md

# Xué 学 — full project guide for Claude

Personal Mandarin-learning PWA (phone-first: iPhone + Honor Magic V5 foldable, also desktop). Public repo `ilianlahlali-stack/xue`, MIT. Owner self-hosts; others self-host with their own keys.

## How to work with this user
- **Answer in French**, short and concrete. Explain steps simply (not a pro dev).
- **Save tokens**: read only the files you need, use `grep`/`sed -n` ranges, no broad exploration, no re-reading files you just edited.
- Implement → run checks → verify in the in-app browser when UI changes (user logs in themselves) → commit → push.
- Ask before anything destructive or that touches the user's real data in bulk.

## Stack
- Next.js **16** App Router — breaking changes vs. training data: `src/proxy.ts` replaces middleware; read `node_modules/next/dist/docs/` when unsure. Route files may only export route handlers/config (helpers go in `src/lib`).
- React 19 (lint has React-compiler rules: no setState directly in effects, no ref writes during render), TypeScript, Tailwind CSS 4 (CSS vars via `@theme inline`; colors: accent, warn, good, muted, line, surface, surface-2, ink, bg + `-soft` variants), lucide-react icons.
- Supabase: email/password auth, Postgres, RLS policy "own rows" (`user_id = (select auth.uid())`, `user_id default auth.uid()`), `@supabase/ssr` clients (`src/lib/supabase/client.ts` browser, `server.ts` routes), publishable key.
- AI: OpenRouter through the `openai` SDK, `baseURL https://openrouter.ai/api/v1`. Models from env: `OPENROUTER_MODEL` (default `deepseek/deepseek-v4-flash`), `OPENROUTER_VISION_MODEL` (`deepseek/deepseek-v4.1-flash`). Calls use `response_format: json_object`, low temperature, extras `{ reasoning: { enabled: false }, provider: { sort: "latency" } }`. Every AI answer is parsed/validated with **zod** and sanitized; prompts are in French; items are numbered so the model answers with indices.
- Other libs: `pinyin-pro` + own helpers, `ts-fsrs` (spaced repetition), `hanzi-writer` + `hanzi-writer-data` (animation only), BlockNote (`@blocknote/react`, `@blocknote/mantine`, fr locale, dynamic import `ssr:false`), Vitest + PGlite.
- PWA via `src/app/manifest.ts` (no service worker).

## Env (`.env.local`, never committed; example in `.env.local.example`)
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `OPENROUTER_API_KEY`, optional `OPENROUTER_MODEL`, `OPENROUTER_VISION_MODEL`. Same vars in Vercel. Never print the OpenRouter key.

## File map
- `src/lib/db.ts` — ALL browser data access. Words (`WORD_SELECT` incl. `word_categories(category_id)` → `category_ids`), `addWord(input, categoryIds)`, `updateWord`, `setWordCategories`, `addWordsToCategory`, categories CRUD, characters (`addCharacter`, `addCharactersIfMissing` upsert on `user_id,hanzi`), classifiers CRUD, `dueCards(kind)`, `recordReview`, `dueCounts`, grammar sections CRUD, `addGrammarFromPractice` (inbox section "Découvertes en Practice"), conversations/messages, `supabaseBackupDb`, `autoCategorize` / `autoCategorizeQuietly` / `removeCategoryLinks`.
- `src/lib/types.ts` — Word (hanzi nullable, pinyin required, kind `word|expression`, literal, source, category_ids), Character (`is_radical`), Category, Classifier, ReviewCard (word_id | character_id | classifier_id), GrammarSection, Conversation, Message.
- `src/lib/pinyin.ts` — `numbersToMarks`, `normalizePinyin`, `pinyinMatches` (一/不 leniency), `sentencePinyin`, `wordPinyin`, `hasHanzi`, `matchesSearch` (tone-insensitive).
- `src/lib/srs.ts` — FSRS scheduler (fuzz) + `previewScheduler` without fuzz for labels (avoids hydration mismatch).
- `src/lib/handwriting.ts` — shape-based handwriting check (bbox normalize, alignment candidates incl. ICP + edge fits, pick min residual, nearest-stroke ownership, lenient/strict thresholds).
- `src/lib/backup.ts` + `localBackup.ts` — JSON export/import (idempotent, natural keys) + on-device IndexedDB snapshots.
- `src/lib/blocks.ts` — BlockNote block helpers.
- `src/lib/ai/` — `prompt.ts` (practice system prompt), `schema.ts`, `postprocess.ts` (clean practice replies), `search.ts` (theme search, MIN_SCORE 2), `characters.ts` (photo/list → characters, asterisk rule), `grammar.ts` (AI grammar notes → blocks), `exercise.ts` (exercise generation/parsing/answer matching), `categorize.ts` (file words into categories).
- `src/app/api/` — `practice`, `search`, `characters`, `grammar`, `exercise`, `exercise/check`, `categorize` (all POST, auth via server Supabase client, 401 if not logged in).
- Pages `src/app/(app)/`: `page.tsx` (home), `mots/` (words, + `test`, `classificateurs/` + `test`), `caracteres/` (+ `test`), `structure/` (+ `exercice`), `practice/` (+ `[id]`), `reglages/` (backups, settings). Login at `src/app/login`.
- Components `src/components/`: `ui.tsx` (Button, Input, Textarea, Label, Card, Page, PageHeader, EmptyState, Sheet, Chip, Segmented, Spinner, cx), `AppShell.tsx` (nav; bottom nav on mobile), `WordForm.tsx`, `Categories.tsx` (CategoryPicker, CategoryManager, `AUTO_CATEGORIZE_FLAG`), `Quiz.tsx` (`useStoredFlag` localStorage prefs), `VocabTabs.tsx`, `WritingPad.tsx`, `HanziWriterBoard.tsx`, `BulkAddCharacters.tsx`, `AiGrammar.tsx`, `ExercisePicker.tsx`, `SpeakButton.tsx`.
- `supabase/schema.sql` — full fresh install. `supabase/migrations/002…005` — upgrades (all applied on the owner's DB).
- Tests `src/lib/__tests__/*.test.ts` (+ fixtures `medians.json`, `schema-v1.sql`). Use neutral names (Tom/汤姆) in tests, never the owner's.
- Docs: `README.md` (EN, main), `README.fr.md`, `README.zh-CN.md` — keep all three in sync (features list, API route table, migrations table). `LICENSE` MIT.

## Database essentials
Tables: words, characters, categories, word_categories (pk word_id+category_id), review_cards (exactly one of word/character/classifier id, unique (x_id, mode)), review_logs, grammar_sections (nested, BlockNote JSON), conversations, messages, classifiers.
Triggers: create review cards on insert (words, characters, classifiers); `character_to_word` — a non-radical character with pinyin inserts a word (on conflict user_id,hanzi do nothing), also when `is_radical` flips to false; `touch_updated_at`.

## Product rules (decided by the user — don't change)
- **Words are pinyin-first**: pinyin required, characters optional and shown smaller. A pinyin-only word is fine; a character-only word is not.
- Characters used alone automatically become words; characters not used alone as a word (radicals, bound morphemes like 们, 日 in compounds) get the **asterisk** (`is_radical`) and don't become words. Words never auto-create characters.
- **Handwriting is judged by shape similarity, never stroke order.** Don't reintroduce stroke-order checks.
- AI-generated content (grammar notes, examples, categories…) must be **100% editable**, with preview and/or undo.
- Categories are user-created; expressions/chengyu are a word `kind` with literal meaning.
- Classifiers tab (个, 只, 杯, 本…) with SRS test.
- Structure: nested editable grammar notes, "✨ IA" drafting, exercises per section and "Créer un exercice" multi-rule picker (2 choice, 2 fill, 1 reorder, 1 translate; different each time).
- Practice: AI chat correcting pinyin/hanzi sentences, using known words/rules; new words/rules added in one tap.
- Signups stay **open** unless the user says otherwise.

## Shipping rules
- Before commit: `npx vitest run`, `npm run lint`, `npm run build` (all must pass).
- Commit author email must remain the repo-local **GitHub noreply** address (Vercel blocks other emails). End commit messages with the Co-Authored-By line from the system reminder.
- Push to `main` = automatic Vercel deploy.
- Repo is **public**: never commit secrets, `.env.local`, Supabase project ref, the live site URL, or personal emails. Never push the local tag `archive/private-history`.
- DB changes: new numbered migration in `supabase/migrations/` + update `schema.sql`; test SQL on PGlite in Vitest; copy SQL to the user's clipboard (`pbcopy`) — they run it in the Supabase SQL Editor — BEFORE pushing code that depends on it. Add it to the README migrations tables.
- New AI features: prompt builder + zod parser in `src/lib/ai/`, unit tests for prompt/parser, one live check with the real model (read key from `.env.local` without printing it; run with `npx jiti`).

## Dev / verification
- Dev server: `preview_start` with name `dev` (`.claude/launch.json`, port 3000). Never start it via Bash.
- The app needs login: ask the user to log in in the in-app browser; never type their password.
- Mobile layout: check narrow widths (Magic V5 folded ≈ narrow phone); avoid horizontal overflow (grid-cols-1 base).

## Current state (2026-12-11)
AI auto-categorization of new words is shipped (`src/lib/ai/categorize.ts`, `/api/categorize`, only adds links, returns them for undo). 75 tests.
Next step: the user's next feature.

Ideas offered but not requested: per-user daily AI message limit.
