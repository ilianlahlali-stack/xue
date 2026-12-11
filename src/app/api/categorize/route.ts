import OpenAI from "openai";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  buildCategorizePrompt,
  chunkSize,
  EXAMPLES_PER_CATEGORY,
  newLinks,
  parseCategorize,
  type Assignment,
  type CategorizableWord,
  type CategoryForAi,
} from "@/lib/ai/categorize";

export const maxDuration = 60;

type Body = {
  /** Words that were just added: filed in every category that fits, on top of the ones already picked. */
  wordIds?: string[];
  /** Words created from characters: only the ones without any category yet. */
  hanzi?: string[];
  /** Every word without a category. */
  scope?: "uncategorized";
  /** Fill one category with the words that belong in it. */
  categoryId?: string;
};

type WordRow = CategorizableWord & { word_categories: { category_id: string }[] };

const MAX_BULK = 300;
const MAX_ONE_CATEGORY = 600;
const PARALLEL_CALLS = 5;

/** Files the user's words in their own categories ("吃" → Verbes, Nourriture). Only adds links, never removes any. */
export async function POST(request: Request) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) return NextResponse.json({ error: "OPENROUTER_API_KEY manquante (voir le README)." }, { status: 500 });

  const body = (await request.json().catch(() => ({}))) as Body;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Non connecté" }, { status: 401 });

  const [categoriesRes, wordsRes] = await Promise.all([
    supabase.from("categories").select("id, name, icon").order("position").order("name"),
    supabase
      .from("words")
      .select("id, hanzi, pinyin, translation, literal, kind, word_categories(category_id)")
      .order("created_at", { ascending: false })
      .limit(5000),
  ]);
  if (categoriesRes.error) return NextResponse.json({ error: categoriesRes.error.message }, { status: 500 });
  if (wordsRes.error) return NextResponse.json({ error: wordsRes.error.message }, { status: 500 });

  const allWords = (wordsRes.data ?? []) as WordRow[];
  const linked = new Map(allWords.map((w) => [w.id, w.word_categories.map((l) => l.category_id)]));
  let categories = (categoriesRes.data ?? []) as Omit<CategoryForAi, "examples">[];

  let targets: WordRow[];
  let cap: number;
  if (body.categoryId) {
    categories = categories.filter((c) => c.id === body.categoryId);
    if (!categories.length) return NextResponse.json({ error: "Catégorie introuvable." }, { status: 404 });
    targets = allWords.filter((w) => !linked.get(w.id)?.includes(body.categoryId!));
    cap = MAX_ONE_CATEGORY;
  } else if (body.scope === "uncategorized") {
    targets = allWords.filter((w) => !linked.get(w.id)?.length);
    cap = MAX_BULK;
  } else if (body.hanzi?.length) {
    const wanted = new Set(body.hanzi);
    targets = allWords.filter((w) => w.hanzi && wanted.has(w.hanzi) && !linked.get(w.id)?.length);
    cap = MAX_BULK;
  } else if (body.wordIds?.length) {
    const wanted = new Set(body.wordIds);
    targets = allWords.filter((w) => wanted.has(w.id));
    cap = 50;
  } else {
    return NextResponse.json({ error: "Rien à ranger." }, { status: 400 });
  }

  const remaining = Math.max(0, targets.length - cap);
  targets = targets.slice(0, cap);
  if (!categories.length || !targets.length) return NextResponse.json({ added: [], checked: targets.length, remaining });

  // A few words already in each category tell the model what the user puts there.
  const withExamples: CategoryForAi[] = categories.map((c) => ({
    ...c,
    examples: allWords.filter((w) => linked.get(w.id)?.includes(c.id)).slice(0, EXAMPLES_PER_CATEGORY),
  }));

  const size = chunkSize(withExamples.length);
  const chunks: CategorizableWord[][] = [];
  for (let i = 0; i < targets.length; i += size) {
    chunks.push(
      targets.slice(i, i + size).map((w) => ({
        id: w.id,
        hanzi: w.hanzi,
        pinyin: w.pinyin,
        translation: w.translation,
        literal: w.literal,
        kind: w.kind,
      }))
    );
  }

  const client = new OpenAI({ apiKey, baseURL: "https://openrouter.ai/api/v1", defaultHeaders: { "X-Title": "Chinese learning dashboard" } });
  async function classify(words: CategorizableWord[]): Promise<Assignment[] | null> {
    try {
      const completion = await client.chat.completions.create({
        model: process.env.OPENROUTER_MODEL || "deepseek/deepseek-v4-flash",
        messages: [{ role: "user", content: buildCategorizePrompt(withExamples, words) }],
        response_format: { type: "json_object" },
        temperature: 0.1,
        max_tokens: 3000,
        ...({ reasoning: { enabled: false }, provider: { sort: "latency" } } as object),
      });
      return parseCategorize(completion.choices[0]?.message?.content ?? "", words, withExamples);
    } catch {
      return null;
    }
  }

  const results: (Assignment[] | null)[] = [];
  for (let i = 0; i < chunks.length; i += PARALLEL_CALLS) {
    results.push(...(await Promise.all(chunks.slice(i, i + PARALLEL_CALLS).map(classify))));
  }
  if (results.every((r) => r === null)) {
    return NextResponse.json({ error: "L'IA n'a pas pu ranger les mots, réessaie." }, { status: 502 });
  }

  const added = newLinks(results.flatMap((r) => r ?? []), linked);
  const rows = added.flatMap(({ word_id, category_ids }) => category_ids.map((category_id) => ({ word_id, category_id })));
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await supabase
      .from("word_categories")
      .upsert(rows.slice(i, i + 500), { onConflict: "word_id,category_id", ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    added,
    checked: targets.length,
    remaining,
    failed: results.filter((r) => r === null).length,
  });
}
