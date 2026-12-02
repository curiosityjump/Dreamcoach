/**
 * Think out loud's test planner (pure, no network). Used only by a server that is not production and has
 * DC_AI_FAKE=1 (the end-to-end tests), so the steps of the feature can be exercised without the model. It follows a
 * few plain rules and is labelled on the screen and in its summary.
 */
import type { ThinkItemCore } from '../shared/types.ts';

export interface SampleData {
  /** Open projects, most recently active first. */
  projects: { id: number; name: string }[];
  /** Open tasks. */
  tasks: { id: number; title: string; projectId: number }[];
}

const blank = (ref: string, kind: ThinkItemCore['kind'], title: string, why: string): ThinkItemCore =>
  ({ ref, kind, title, notes: '', why, tasks: [], projectId: 0, projectRef: '', taskId: 0, taskRef: '', column: '', when: '', deadline: false, who: '', importance: '', labels: [], rank: 0 });
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const SOMEDAY = /\b(someday|some day|one day|maybe|eventually)\b/i;
export const SAMPLE_MAX = 8;

export function samplePlan(text: string, data: SampleData, revised = false): { summary: string; questions: string[]; items: ThinkItemCore[] } {
  const sentences = text.split(/[.!?\n]+/).map((s) => s.replace(/\s+/g, ' ').trim()).filter((s) => s.length > 2).slice(0, SAMPLE_MAX);
  const items: ThinkItemCore[] = [];
  sentences.forEach((s, i) => {
    const ref = `i${i + 1}`;
    const low = s.toLowerCase();
    if (SOMEDAY.test(s)) {
      const title = cap(s.replace(/^(and |but |so )?(maybe|someday|some day|one day|eventually)[ ,]*(one day|someday|some day)?[ ,]*(we ((could|should|can|might) )?)?/i, '').trim() || s);
      items.push({ ...blank(ref, 'idea', title, 'it sounds like a thought for later'), notes: s === title ? '' : s });
      return;
    }
    const task = data.tasks.filter((t) => t.title.trim().length > 3 && low.includes(t.title.trim().toLowerCase())).sort((a, b) => b.title.length - a.title.length)[0];
    if (task) {
      const at = low.indexOf(task.title.trim().toLowerCase());
      const rest = (s.slice(0, at) + ' ' + s.slice(at + task.title.trim().length)).replace(/\s+/g, ' ').replace(/^[\s:;,–-]+|[\s:;,–-]+$/g, '').trim();
      items.push({ ...blank(ref, 'comment', task.title, 'it is about a task the team already has'), taskId: task.id, notes: cap(rest || s) });
      return;
    }
    const named = data.projects.find((p) => p.name.trim().length > 3 && low.includes(p.name.trim().toLowerCase()));
    const project = named ?? data.projects[0];
    if (!project) {
      items.push(blank(ref, 'idea', cap(s), 'there is no open project to put it in yet'));
      return;
    }
    items.push({ ...blank(ref, 'task', cap(s), named ? 'it names this project' : 'a single thing to do, placed in the most recently active project'), projectId: project.id });
  });
  const summary = !items.length
    ? 'Sample plan. There was not enough there to sort. Try a few full sentences.'
    : revised
      ? 'Sample plan. The sample planner does not read change requests, so this is the same plan as before. Untick anything you do not want.'
      : `Sample plan. One suggestion for each of your ${items.length === 1 ? 'sentence' : `${items.length} sentences`}, made by simple rules rather than the AI.`;
  return { summary, questions: [], items };
}
