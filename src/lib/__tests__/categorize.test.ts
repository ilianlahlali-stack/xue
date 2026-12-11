import { describe, expect, it } from "vitest";
import { buildCategorizePrompt, chunkSize, newLinks, parseCategorize, type CategorizableWord } from "@/lib/ai/categorize";

const w = (id: string, hanzi: string | null, pinyin: string, translation: string, kind: "word" | "expression" = "word"): CategorizableWord => ({
  id,
  hanzi,
  pinyin,
  translation,
  literal: "",
  kind,
});

const words = [w("a", "看", "kàn", "regarder"), w("b", null, "píngguǒ", "pomme"), w("c", "马马虎虎", "mǎmahǔhǔ", "comme ci comme ça", "expression")];
const categories = [
  { id: "verbs", name: "Verbes", icon: "🏃", examples: [w("x", "吃", "chī", "manger"), w("y", "喝", "hē", "boire")] },
  { id: "food", name: "Nourriture", icon: null, examples: [] },
];

describe("AI category filing", () => {
  it("numbers categories (with what's already inside) and words", () => {
    const prompt = buildCategorizePrompt(categories, words);
    expect(prompt).toContain("1. 🏃 Verbes — déjà dedans : 吃 chī (manger), 喝 hē (boire)");
    expect(prompt).toContain("2. Nourriture — vide pour l'instant");
    expect(prompt).toContain("1. 看 (kàn) — regarder");
    expect(prompt).toContain("2. (píngguǒ) — pomme");
    expect(prompt).toContain("3. 马马虎虎 (mǎmahǔhǔ) — comme ci comme ça [expression]");
  });

  it("maps numbers back to ids, merges repeats and drops bad numbers", () => {
    const raw =
      '```json\n{"words":[{"n":1,"categories":[1]},{"n":"2","categories":["2", 7]},{"n":1,"categories":[1,2]},{"n":9,"categories":[1]},{"n":3,"categories":[]}]}\n```';
    expect(parseCategorize(raw, words, categories)).toEqual([
      { word_id: "a", category_ids: ["verbs", "food"] },
      { word_id: "b", category_ids: ["food"] },
    ]);
  });

  it("accepts a single number instead of a list", () => {
    expect(parseCategorize('{"words":[{"n":1,"categories":1}]}', words, categories)).toEqual([{ word_id: "a", category_ids: ["verbs"] }]);
  });

  it("accepts an empty answer and rejects garbage", () => {
    expect(parseCategorize('{"words": []}', words, categories)).toEqual([]);
    expect(parseCategorize("{}", words, categories)).toEqual([]);
    expect(parseCategorize("je ne sais pas", words, categories)).toBeNull();
  });

  it("keeps only links that don't exist yet", () => {
    const existing = new Map([
      ["a", ["verbs"]],
      ["b", ["food"]],
    ]);
    expect(
      newLinks(
        [
          { word_id: "a", category_ids: ["verbs", "food"] },
          { word_id: "b", category_ids: ["food"] },
          { word_id: "c", category_ids: ["food"] },
        ],
        existing
      )
    ).toEqual([
      { word_id: "a", category_ids: ["food"] },
      { word_id: "c", category_ids: ["food"] },
    ]);
  });

  it("sends more words per call when there is a single category", () => {
    expect(chunkSize(1)).toBeGreaterThan(chunkSize(5));
  });
});
