// The server's question-and-answer features are keyed by lesson. Light Dunes has no
// lessons (yet), so the list is empty and those actions answer "no such lesson".
export type Lesson = { slug: string; title: string };
export const LESSONS: Lesson[] = [];
export function getLesson(slug: string): Lesson | undefined {
  return LESSONS.find((l) => l.slug === slug);
}
