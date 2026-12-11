import { z } from "zod";

export type CategorizableWord = {
  id: string;
  hanzi: string | null;
  pinyin: string;
  translation: string;
  literal: string;
  kind: "word" | "expression";
};

/** A user category, with a few of the words already filed in it to show what it is about. */
export type CategoryForAi = { id: string; name: string; icon: string | null; examples: CategorizableWord[] };

export type Assignment = { word_id: string; category_ids: string[] };

export const EXAMPLES_PER_CATEGORY = 4;

/** Smaller batches keep answers reliable; a single category leaves room for more words per call. */
export function chunkSize(categoryCount: number): number {
  return categoryCount === 1 ? 120 : 60;
}

function describeWord(w: CategorizableWord): string {
  const meaning = [w.translation, w.literal && `litt. ${w.literal}`].filter(Boolean).join(" ; ") || "?";
  return `${w.hanzi ? `${w.hanzi} ` : ""}(${w.pinyin}) — ${meaning}${w.kind === "expression" ? " [expression]" : ""}`;
}

function describeExample(w: CategorizableWord): string {
  return `${w.hanzi ? `${w.hanzi} ` : ""}${w.pinyin}${w.translation ? ` (${w.translation})` : ""}`;
}

/** Categories and words are numbered so the model answers with short indices instead of copying text. */
export function buildCategorizePrompt(categories: CategoryForAi[], words: CategorizableWord[]): string {
  const categoryList = categories
    .map((c, i) => {
      const name = `${c.icon ? `${c.icon} ` : ""}${c.name}`;
      const inside = c.examples.length
        ? `déjà dedans : ${c.examples.slice(0, EXAMPLES_PER_CATEGORY).map(describeExample).join(", ")}`
        : "vide pour l'instant";
      return `${i + 1}. ${name} — ${inside}`;
    })
    .join("\n");
  const wordList = words.map((w, i) => `${i + 1}. ${describeWord(w)}`).join("\n");

  return `Tu aides un apprenant francophone à ranger son vocabulaire chinois dans SES catégories.

Ses catégories :
${categoryList}

Mots à ranger :
${wordList}

Pour chaque mot, choisis les catégories où l'apprenant le rangerait lui-même, d'après le nom de la catégorie et les mots déjà dedans :
- Catégorie grammaticale (verbes, adjectifs, pronoms, adverbes, mots interrogatifs, conjonctions…) : range le mot selon son emploi le plus courant en mandarin. Ex. 吃 → verbe, 好 → adjectif, 很 → adverbe, 我 → pronom.
- Catégorie thématique (nourriture, maison, famille, transports, temps…) : le mot doit clairement faire partie du thème, comme dans une fiche de vocabulaire sur ce thème, pas un lien lointain. Ex. 米饭 et 吃 → nourriture ; 门 → maison.
- Un mot peut aller dans plusieurs catégories, ou dans aucune.
- Si le nom d'une catégorie ne dit pas ce qu'elle contient (« Leçon 3 », « HSK 1 », « Divers », « À revoir »…), n'y range rien : c'est une liste que l'apprenant remplit lui-même.
- N'utilise que les numéros ci-dessus, n'invente pas de catégorie.

Réponds UNIQUEMENT avec un objet JSON, en ne listant que les mots qui vont dans au moins une catégorie :
{"words": [{"n": 1, "categories": [1, 2]}]}
- n : le numéro du mot
- categories : les numéros de ses catégories`;
}

const numberList = z.preprocess(
  (v) => (Array.isArray(v) ? v : v === null || v === undefined || v === "" ? [] : [v]),
  z.array(z.coerce.number().int())
);

const categorizeSchema = z.object({
  words: z.array(z.object({ n: z.coerce.number().int(), categories: numberList.default([]) })).default([]),
});

/** Maps the model's numbered answer back to ids, ignoring bad numbers. Words without a category are left out. */
export function parseCategorize(
  raw: string,
  words: Pick<CategorizableWord, "id">[],
  categories: Pick<CategoryForAi, "id">[]
): Assignment[] | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  let parsed;
  try {
    parsed = categorizeSchema.safeParse(JSON.parse(raw.slice(start, end + 1)));
  } catch {
    return null;
  }
  if (!parsed.success) return null;

  const byWord = new Map<string, Set<string>>();
  for (const { n, categories: picked } of parsed.data.words) {
    const word = words[n - 1];
    if (!word) continue;
    const set = byWord.get(word.id) ?? new Set<string>();
    for (const c of picked) {
      const category = categories[c - 1];
      if (category) set.add(category.id);
    }
    if (set.size) byWord.set(word.id, set);
  }
  return [...byWord].map(([word_id, ids]) => ({ word_id, category_ids: [...ids] }));
}

/** Keeps only the links that don't exist yet, so the caller knows exactly what it added (and can undo it). */
export function newLinks(assignments: Assignment[], existing: Map<string, string[]>): Assignment[] {
  return assignments
    .map(({ word_id, category_ids }) => {
      const have = new Set(existing.get(word_id) ?? []);
      return { word_id, category_ids: category_ids.filter((id) => !have.has(id)) };
    })
    .filter((a) => a.category_ids.length > 0);
}
