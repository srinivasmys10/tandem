/**
 * Practice strands and the broader goals they serve.
 *
 * Strands are parallel tracks: piece practice (Core, Songbook and My music)
 * and Reading (one-pass sight-reading drills). Reading never unlocks or locks
 * a piece, and piece progress never locks a reading drill. Goals are a light
 * preference stored with practice settings; they suggest where to start but
 * never restrict what can be practised.
 */

export type PracticeStrand = 'pieces' | 'reading';

export type ReadingCategory = 'notes' | 'intervals' | 'keys' | 'rhythm';

export type GoalId =
  | 'pieces'
  | 'rhythm'
  | 'technique'
  | 'ear'
  | 'theory'
  | 'sight-reading'
  | 'habit';

export interface StrandInfo {
  id: PracticeStrand;
  label: string;
  short: string;
  description: string;
}

export const STRANDS: readonly StrandInfo[] = [
  {
    id: 'pieces',
    label: 'Pieces',
    short: 'Core, Songbook & My music',
    description:
      'Play complete two-hand pieces with wait or timed mode, scoring, clean passes and Focus planning.',
  },
  {
    id: 'reading',
    label: 'Reading',
    short: 'One-pass sight-reading drills',
    description:
      'Read a short staff once through with no hand colours or falling notes. Every drill is open from the start.',
  },
];

export const READING_CATEGORIES: readonly { id: ReadingCategory; label: string }[] = [
  { id: 'notes', label: 'Notes' },
  { id: 'intervals', label: 'Intervals' },
  { id: 'keys', label: 'Keys' },
  { id: 'rhythm', label: 'Rhythm' },
];

export function readingCategoryLabel(category: ReadingCategory): string {
  return READING_CATEGORIES.find((entry) => entry.id === category)?.label ?? category;
}

export interface PracticeGoal {
  id: GoalId;
  label: string;
  summary: string;
  /** The strand that best serves this goal today. */
  strand: PracticeStrand;
  /** Reading category to suggest when the goal points at Reading. */
  readingCategory?: ReadingCategory;
  /** A concrete next step shown beside the goal picker. */
  suggestion: string;
  /** Optional link elsewhere in Tandem (e.g. Focus). */
  href?: string;
  hrefLabel?: string;
}

export const PRACTICE_GOALS: readonly PracticeGoal[] = [
  {
    id: 'pieces',
    label: 'Playing pieces well',
    summary: 'Build a small repertoire of complete two-hand pieces.',
    strand: 'pieces',
    suggestion:
      'Pick the next Core piece, start in wait mode, then take it to timed mode for two clean passes.',
  },
  {
    id: 'rhythm',
    label: 'Rhythm & timing',
    summary: 'Keep a steady pulse through rests, ties and dotted rhythms.',
    strand: 'reading',
    readingCategory: 'rhythm',
    suggestion:
      'Try the single-line rhythm drills, then play a favourite piece with the beat and clicks on.',
  },
  {
    id: 'technique',
    label: 'Technique & fingering',
    summary: 'Move evenly between notes and use comfortable fingers.',
    strand: 'pieces',
    suggestion:
      'Use wait mode on a Core piece at a slow tempo and watch the fingering numbers on each hand.',
  },
  {
    id: 'ear',
    label: 'Playing by ear',
    summary: 'Find the next note by listening as much as by looking.',
    strand: 'pieces',
    suggestion:
      'Hide the falling notes and try the first phrase of a familiar Songbook tune from memory.',
  },
  {
    id: 'theory',
    label: 'Music theory',
    summary: 'Recognise keys, accidentals and how notes sit on the staff.',
    strand: 'reading',
    readingCategory: 'keys',
    suggestion:
      'Read the key-signature and accidental drills, saying each key and altered note out loud.',
  },
  {
    id: 'sight-reading',
    label: 'Sight-reading fluency',
    summary: 'Play a new score accurately the first time through.',
    strand: 'reading',
    suggestion:
      'Choose a Reading drill, look through it before starting, then play it once with no guidance.',
  },
  {
    id: 'habit',
    label: 'Practice habit',
    summary: 'Sit down regularly for a short, shaped session.',
    strand: 'pieces',
    suggestion:
      'Plan a 10-minute Focus session. Tandem chooses a warm-up, main drill and a little free play.',
    href: '#focus',
    hrefLabel: 'Open Focus',
  },
];

export function isPracticeStrand(value: unknown): value is PracticeStrand {
  return value === 'pieces' || value === 'reading';
}

export function isGoalId(value: unknown): value is GoalId {
  return typeof value === 'string' && PRACTICE_GOALS.some((goal) => goal.id === value);
}

export function goalInfo(id: GoalId): PracticeGoal {
  return PRACTICE_GOALS.find((goal) => goal.id === id) ?? PRACTICE_GOALS[0];
}
