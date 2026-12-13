import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { StudyLibrary, buildQuiz, noteWords, parseCards, scheduleCard, topicDate } from "./studyLibrary.js";

const dirs: string[] = [];
afterEach(async () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));

const TEMPLATE = `# Laws of heredity

**Official date:** 3 November 2026  
**Official topic:** Laws of heredity  
**Session type:** Theory.

## Class notes

## Key terms, diagrams, and processes

## Questions for the next test

- [ ]
`;

describe("study library", () => {
  it("reads cards and key terms, ignores an empty template", () => {
    expect(parseCards(TEMPLATE, "a.md")).toEqual([]);
    expect(noteWords(TEMPLATE)).toBeLessThan(25);
    expect(topicDate(TEMPLATE)).toBe("2026-11-03");
    const cards = parseCards(
      `${TEMPLATE}\n## Key terms\n\n- Allele — a version of a gene\n- **Genotype**: the set of alleles\n\n## Карточки\n\n- What is F1? :: First filial generation\n- What is F1? :: duplicate`,
      "a.md"
    );
    expect(cards.map((card) => [card.question, card.answer, card.source])).toEqual([
      ["Allele", "a version of a gene", "term"],
      ["Genotype", "the set of alleles", "term"],
      ["What is F1?", "First filial generation", "card"]
    ]);
  });

  it("spaces reviews out and brings a forgotten card back the same day", () => {
    const now = new Date(2026, 11, 12, 10);
    const first = scheduleCard(undefined, 2, now);
    expect(first.interval).toBe(1);
    const second = scheduleCard(first, 2, now);
    expect(second.interval).toBe(3);
    const third = scheduleCard(second, 2, now);
    expect(third.interval).toBe(8);
    const again = scheduleCard(third, 0, now);
    expect(again.reps).toBe(0);
    expect(new Date(again.due).getTime() - now.getTime()).toBe(10 * 60_000);
    expect(scheduleCard(undefined, 3, now).interval).toBe(4);
  });

  it("builds subjects, a review queue, quizzes, and writes cards into the note", async () => {
    const vault = await mkdtemp(path.join(os.tmpdir(), "zaru-study-"));
    dirs.push(vault);
    const notes = path.join(vault, "University", "Biology", "Notes");
    await mkdir(notes, { recursive: true });
    await writeFile(path.join(vault, "University", "Biology", "00 - Course Overview.md"), "# Biology\n\n**Schedule:** Tue 14:00\n");
    await writeFile(path.join(notes, "00 - Quick Notes.md"), "Date:\n");
    await writeFile(path.join(notes, "19 - Laws of heredity.md"), TEMPLATE);
    await writeFile(
      path.join(notes, "20 - Cells.md"),
      "# Cells\n\n**Date:** 2099-01-05\n\n## Карточки\n\n- Q1 :: A1\n- Q2 :: A2\n- Q3 :: A3\n- Q4 :: A4\n"
    );
    const library = new StudyLibrary(vault, "University", path.join(vault, ".zaru", "srs.json"));
    const now = new Date(2026, 11, 12, 10);
    const [subject] = await library.overview(now);
    expect(subject).toMatchObject({ name: "Biology", topics: 2, filled: 1, cards: 4, due: 0, fresh: 4, schedule: "Tue 14:00" });
    expect(subject!.next).toMatchObject({ title: "Cells", date: "2099-01-05" });

    const queue = await library.reviewQueue(undefined, now);
    expect(queue).toHaveLength(4);
    await library.grade(queue[0]!.id, 0, now);
    const later = new Date(now.getTime() + 11 * 60_000);
    expect((await library.reviewQueue("Biology", later))[0]!.id).toBe(queue[0]!.id);

    const quiz = buildQuiz(queue.map((card) => ({ ...card })), 3, () => 0.3);
    expect(quiz).toHaveLength(3);
    for (const question of quiz) expect(question.options[question.correct]).toBe(queue.find((card) => card.id === question.cardId)!.answer);

    const rel = "University/Biology/Notes/19 - Laws of heredity.md";
    expect(await library.appendCards(rel, [{ question: "Mendel's first law?", answer: "Uniformity of F1" }])).toBe(1);
    expect(await library.appendCards(rel, [{ question: "Mendel's first law?", answer: "again" }])).toBe(0);
    await library.appendNotes(rel, "- Dominant and recessive alleles");
    const text = await readFile(path.join(vault, rel), "utf8");
    expect(text).toContain("## Class notes\n\n- Dominant and recessive alleles\n");
    expect(text).toContain("## Карточки\n\n- Mendel's first law? :: Uniformity of F1");
    expect(() => library.abs("Other/secret.md")).toThrow();

    const created = await library.createTopic("Biology", "Mitosis");
    expect(created).toBe("University/Biology/Notes/21 - Mitosis.md");
  });
});
