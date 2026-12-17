/** "Ask the data" (Director): what the browser sends and what the server answers. */

export const INSIGHTS_MAX_QUESTION = 600;
export const INSIGHTS_MAX_HISTORY = 8;

export interface InsightsStatus {
  /** False when the server has no AI key: the page and its button are then hidden. */
  available: boolean;
  maxQuestionChars: number;
  perHour: number;
  remainingThisHour: number;
  /** Sample (demo) data only: questions left today for everyone trying the sample together. null for real data. */
  demoRemainingToday: number | null;
  /** Example questions built from what exists in the viewer's realm. */
  examples: string[];
}

export interface InsightTable { columns: string[]; rows: (string | number | null)[][] }

export interface InsightChart {
  /** line: a change over time. bars: a comparison (or a before and after). */
  kind: 'line' | 'bars';
  title: string;
  unit: string;
  /** Top of the scale when the measure has one (10 or 100). */
  max: number | null;
  points: { label: string; value: number | null; at?: string; n?: number }[];
}

/** One thing the server worked out for a question: the numbers, and exactly how they were reached. */
export interface InsightResult {
  id: string;
  title: string;
  table: InsightTable;
  chart: InsightChart | null;
  method: { data: string; filters: string[]; people: string; dates: string; notes: string[] };
  caveats: string[];
  /**
   * The look-up that produced this result, exactly as it ran: present only for the analyses Explore offers, so the page
   * can show "Open in Explore" and the Director can run the same thing by hand.
   */
  source?: { tool: string; input: Record<string, unknown> };
}

/** One earlier exchange, kept by the browser only. `modelText` is the answer as the AI wrote it, with what it looked up. */
export interface InsightsTurn { question: string; modelText: string }

export interface InsightsAskInput { question: string; history?: InsightsTurn[] }

export interface InsightsAnswer {
  /** The answer in plain words. */
  answer: string;
  /** The same answer with a note of what was looked up, to send back as history with the next question. */
  modelText: string;
  results: InsightResult[];
  /** Things to keep in mind about the whole answer (not tied to one table). */
  notes: string[];
  /** Dummy data was included in this answer's look-ups (owner decision #189): the answer is marked "Includes dummy data". */
  includesDummy?: true;
  remainingThisHour: number;
  /** As in InsightsStatus. */
  demoRemainingToday: number | null;
}
