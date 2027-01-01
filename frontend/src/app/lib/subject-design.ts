import {
  Workflow,
  Waypoints,
  PanelsTopLeft,
  AudioWaveform,
  ChartScatter,
  Thermometer,
  Shapes,
  ShieldCheck,
  Cloud,
  Atom,
  Beaker,
  Binary,
  BookOpen,
  Brain,
  Calculator,
  CircuitBoard,
  Code,
  Cog,
  Cpu,
  Database,
  Dna,
  DraftingCompass,
  FlaskConical,
  Globe,
  Hammer,
  HardHat,
  Landmark,
  Languages,
  Leaf,
  Library,
  Lightbulb,
  MessageSquare,
  Microscope,
  Network,
  Palette,
  PenTool,
  Ruler,
  Scale,
  Sigma,
  Sparkles,
  Stethoscope,
  Terminal,
  TrendingUp,
  Users,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";

/**
 * Per-subject appearance for the subject grid.
 *
 * Admins design a subject's card from the admin inbox; the chosen keys are stored on
 * `subjects.card_*` and resolved back to classes here. Two rules keep this working:
 *
 *  1. Every Tailwind class is written out in full below. Tailwind generates CSS by scanning
 *     source text, so a class assembled at runtime (`text-${colour}-500`) is never generated.
 *     Do not build class names from parts.
 *  2. An unknown key always falls back instead of throwing, so the database may hold a key
 *     from a newer or older deploy without breaking the grid.
 */

// ---------------------------------------------------------------------------
// Palettes
// ---------------------------------------------------------------------------

export interface SubjectTheme {
  key: string;
  label: string;
  /** Icon glyph on a tinted surface. */
  icon: string;
  /** Tinted surface behind the icon. */
  iconBg: string;
  fill: string;
  border: string;
  gradient: string;
}

export const SUBJECT_THEMES = [
  {
    key: "teal",
    label: "Lagoon",
    icon: "text-teal-800 dark:text-teal-300",
    iconBg: "bg-teal-500/10 dark:bg-teal-400/15",
    fill: "bg-teal-800",
    border: "border-teal-700 dark:border-teal-400",
    gradient: "from-teal-800 to-teal-950",
  },
  {
    key: "sky",
    label: "Blueprint",
    icon: "text-sky-800 dark:text-sky-300",
    iconBg: "bg-sky-500/10 dark:bg-sky-400/15",
    fill: "bg-sky-800",
    border: "border-sky-700 dark:border-sky-400",
    gradient: "from-sky-800 to-sky-950",
  },
  {
    key: "indigo",
    label: "Indigo",
    icon: "text-indigo-800 dark:text-indigo-300",
    iconBg: "bg-indigo-500/10 dark:bg-indigo-400/15",
    fill: "bg-indigo-800",
    border: "border-indigo-700 dark:border-indigo-400",
    gradient: "from-indigo-800 to-indigo-950",
  },
  {
    key: "violet",
    label: "Iris",
    icon: "text-violet-800 dark:text-violet-300",
    iconBg: "bg-violet-500/10 dark:bg-violet-400/15",
    fill: "bg-violet-800",
    border: "border-violet-700 dark:border-violet-400",
    gradient: "from-violet-800 to-violet-950",
  },
  {
    key: "emerald",
    label: "Pine",
    icon: "text-emerald-800 dark:text-emerald-300",
    iconBg: "bg-emerald-500/10 dark:bg-emerald-400/15",
    fill: "bg-emerald-800",
    border: "border-emerald-700 dark:border-emerald-400",
    gradient: "from-emerald-800 to-emerald-950",
  },
  {
    key: "amber",
    label: "Ochre",
    icon: "text-amber-800 dark:text-amber-300",
    iconBg: "bg-amber-500/10 dark:bg-amber-400/15",
    fill: "bg-amber-800",
    border: "border-amber-700 dark:border-amber-400",
    gradient: "from-amber-800 to-amber-950",
  },
  {
    key: "slate",
    label: "Graphite",
    icon: "text-slate-800 dark:text-slate-300",
    iconBg: "bg-slate-500/10 dark:bg-slate-400/15",
    fill: "bg-slate-800",
    border: "border-slate-700 dark:border-slate-400",
    gradient: "from-slate-800 to-slate-950",
  },
  {
    key: "cyan",
    label: "Marine",
    icon: "text-cyan-800 dark:text-cyan-300",
    iconBg: "bg-cyan-500/10 dark:bg-cyan-400/15",
    fill: "bg-cyan-800",
    border: "border-cyan-700 dark:border-cyan-400",
    gradient: "from-cyan-800 to-cyan-950",
  },
  {
    key: "lime",
    label: "Olive",
    icon: "text-lime-800 dark:text-lime-300",
    iconBg: "bg-lime-500/10 dark:bg-lime-400/15",
    fill: "bg-lime-800",
    border: "border-lime-700 dark:border-lime-400",
    gradient: "from-lime-800 to-lime-950",
  },
  {
    key: "orange",
    label: "Copper",
    icon: "text-orange-800 dark:text-orange-300",
    iconBg: "bg-orange-500/10 dark:bg-orange-400/15",
    fill: "bg-orange-800",
    border: "border-orange-700 dark:border-orange-400",
    gradient: "from-orange-800 to-orange-950",
  },
  {
    key: "rose",
    label: "Mulberry",
    icon: "text-rose-800 dark:text-rose-300",
    iconBg: "bg-rose-500/10 dark:bg-rose-400/15",
    fill: "bg-rose-800",
    border: "border-rose-700 dark:border-rose-400",
    gradient: "from-rose-800 to-rose-950",
  },
  {
    key: "red",
    label: "Brick",
    icon: "text-red-800 dark:text-red-300",
    iconBg: "bg-red-500/10 dark:bg-red-400/15",
    fill: "bg-red-800",
    border: "border-red-700 dark:border-red-400",
    gradient: "from-red-800 to-red-950",
  },
  {
    key: "fuchsia",
    label: "Orchid",
    icon: "text-fuchsia-800 dark:text-fuchsia-300",
    iconBg: "bg-fuchsia-500/10 dark:bg-fuchsia-400/15",
    fill: "bg-fuchsia-800",
    border: "border-fuchsia-700 dark:border-fuchsia-400",
    gradient: "from-fuchsia-800 to-fuchsia-950",
  },
] as const satisfies readonly SubjectTheme[];

const THEMES_BY_KEY = new Map<string, SubjectTheme>(SUBJECT_THEMES.map(theme => [theme.key, theme]));
export const DEFAULT_THEME = SUBJECT_THEMES[0];

// ---------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------

export interface SubjectIconOption {
  key: string;
  label: string;
  icon: LucideIcon;
}

/** Curated for engineering/science curricula — keys match the lucide component name. */
export const SUBJECT_ICONS = [
  { key: "calculator", label: "Calculator", icon: Calculator },
  { key: "sigma", label: "Sigma", icon: Sigma },
  { key: "workflow", label: "Algorithms", icon: Workflow },
  { key: "waypoints", label: "Machine learning", icon: Waypoints },
  { key: "panels-top-left", label: "Operating systems", icon: PanelsTopLeft },
  { key: "audio-waveform", label: "Signals", icon: AudioWaveform },
  { key: "chart-scatter", label: "Statistics", icon: ChartScatter },
  { key: "thermometer", label: "Thermodynamics", icon: Thermometer },
  { key: "shapes", label: "Geometry", icon: Shapes },
  { key: "shield-check", label: "Security", icon: ShieldCheck },
  { key: "cloud", label: "Cloud computing", icon: Cloud },
  { key: "binary", label: "Binary", icon: Binary },
  { key: "atom", label: "Atom", icon: Atom },
  { key: "beaker", label: "Beaker", icon: Beaker },
  { key: "flask-conical", label: "Flask", icon: FlaskConical },
  { key: "microscope", label: "Microscope", icon: Microscope },
  { key: "dna", label: "DNA", icon: Dna },
  { key: "leaf", label: "Leaf", icon: Leaf },
  { key: "globe", label: "Globe", icon: Globe },
  { key: "stethoscope", label: "Stethoscope", icon: Stethoscope },
  { key: "terminal", label: "Terminal", icon: Terminal },
  { key: "code", label: "Code", icon: Code },
  { key: "database", label: "Database", icon: Database },
  { key: "cpu", label: "CPU", icon: Cpu },
  { key: "circuit-board", label: "Circuit", icon: CircuitBoard },
  { key: "network", label: "Network", icon: Network },
  { key: "zap", label: "Bolt", icon: Zap },
  { key: "wrench", label: "Wrench", icon: Wrench },
  { key: "cog", label: "Cog", icon: Cog },
  { key: "hammer", label: "Hammer", icon: Hammer },
  { key: "hard-hat", label: "Hard hat", icon: HardHat },
  { key: "pen-tool", label: "Pen tool", icon: PenTool },
  { key: "ruler", label: "Ruler", icon: Ruler },
  { key: "drafting-compass", label: "Compass", icon: DraftingCompass },
  { key: "palette", label: "Palette", icon: Palette },
  { key: "book-open", label: "Book", icon: BookOpen },
  { key: "library", label: "Library", icon: Library },
  { key: "message-square", label: "Speech", icon: MessageSquare },
  { key: "languages", label: "Languages", icon: Languages },
  { key: "users", label: "People", icon: Users },
  { key: "brain", label: "Brain", icon: Brain },
  { key: "lightbulb", label: "Lightbulb", icon: Lightbulb },
  { key: "scale", label: "Scale", icon: Scale },
  { key: "landmark", label: "Landmark", icon: Landmark },
  { key: "trending-up", label: "Trending", icon: TrendingUp },
  { key: "sparkles", label: "Sparkles", icon: Sparkles },
] as const satisfies readonly SubjectIconOption[];

const ICONS_BY_KEY = new Map<string, SubjectIconOption>(SUBJECT_ICONS.map(option => [option.key, option]));
export const DEFAULT_ICON_KEY = "book-open";

// ---------------------------------------------------------------------------
// Structure
// ---------------------------------------------------------------------------

export type CardLayoutKey = "classic" | "gradient" | "spotlight" | "minimal" | "solid" | "outline";
export type CardPatternKey = "none" | "dots" | "grid" | "rays";
export type CardSpanKey = "normal" | "wide";

export const CARD_LAYOUTS: { key: CardLayoutKey; label: string; hint: string }[] = [
  { key: "classic", label: "Classic", hint: "Tinted icon with a matching edge tab" },
  { key: "gradient", label: "Gradient", hint: "Shaded ink header" },
  { key: "spotlight", label: "Spotlight", hint: "Oversized watermark icon" },
  { key: "minimal", label: "Minimal", hint: "Quiet, icon beside the title" },
  { key: "solid", label: "Solid", hint: "Whole card in the theme colour" },
  { key: "outline", label: "Outline", hint: "Transparent with a bold border" },
];

export const CARD_PATTERNS: { key: CardPatternKey; label: string }[] = [
  { key: "none", label: "None" },
  { key: "dots", label: "Dots" },
  { key: "grid", label: "Grid" },
  { key: "rays", label: "Rays" },
];

export const CARD_SPANS: { key: CardSpanKey; label: string; hint: string }[] = [
  { key: "normal", label: "Normal", hint: "One column" },
  { key: "wide", label: "Wide", hint: "Spans two columns" },
];

const LAYOUT_KEYS = new Set<string>(CARD_LAYOUTS.map(layout => layout.key));
const PATTERN_KEYS = new Set<string>(CARD_PATTERNS.map(pattern => pattern.key));
const SPAN_KEYS = new Set<string>(CARD_SPANS.map(span => span.key));

/**
 * Decorative overlay for a card. Built with `currentColor` in inline CSS rather than
 * Tailwind arbitrary values, so it picks up whatever theme colour the wrapper sets and
 * never depends on the class scanner.
 */
export const patternStyle = (pattern: CardPatternKey): CSSProperties | undefined => {
  switch (pattern) {
    case "dots":
      return {
        backgroundImage: "radial-gradient(currentColor 1px, transparent 1.5px)",
        backgroundSize: "12px 12px",
        opacity: 0.18,
      };
    case "grid":
      return {
        backgroundImage:
          "linear-gradient(to right, currentColor 1px, transparent 1px), linear-gradient(to bottom, currentColor 1px, transparent 1px)",
        backgroundSize: "16px 16px",
        opacity: 0.14,
      };
    case "rays":
      return {
        backgroundImage:
          "repeating-linear-gradient(45deg, currentColor 0px, currentColor 1px, transparent 1px, transparent 9px)",
        opacity: 0.12,
      };
    default:
      return undefined;
  }
};

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/** The `subjects` columns this module reads. `Subject` satisfies it structurally. */
export interface SubjectDesignSource {
  slug: string;
  name?: string;
  card_theme?: string | null;
  card_icon?: string | null;
  card_layout?: string | null;
  card_pattern?: string | null;
  card_badge?: string | null;
  card_span?: string | null;
}

/** Editable shape: `null` on a field means "fall back to the derived default". */
export interface SubjectDesignInput {
  card_theme: string | null;
  card_icon: string | null;
  card_layout: string | null;
  card_pattern: string | null;
  card_badge: string | null;
  card_span: string | null;
}

export interface ResolvedSubjectDesign {
  theme: SubjectTheme;
  iconKey: string;
  Icon: LucideIcon;
  layout: CardLayoutKey;
  pattern: CardPatternKey;
  badge: string | null;
  span: CardSpanKey;
}

export const AUTO_DESIGN: SubjectDesignInput = {
  card_theme: null,
  card_icon: null,
  card_layout: null,
  card_pattern: null,
  card_badge: null,
  card_span: null,
};

// Specific courses precede broad disciplines. Match whole words so "lab" cannot
// turn "collaboration" into a chemistry course. Names also cover opaque course IDs.
type CourseRule = [
  RegExp,
  (typeof SUBJECT_THEMES)[number]["key"],
  (typeof SUBJECT_ICONS)[number]["key"],
];

const COURSE_RULES: CourseRule[] = [
  [/\b(machine learning|deep learning|artificial intelligence|ai|ml|neural networks?)\b/, "teal", "waypoints"],
  [/\b(data structures?|algorithms?|dsa)\b/, "teal", "workflow"],
  [/\b(databases?|data base|dbms|sql)\b/, "teal", "database"],
  [/\b(operating systems?|os)\b/, "teal", "panels-top-left"],
  [/\b(cyber ?security|security|cryptography)\b/, "teal", "shield-check"],
  [/\bcloud\b/, "teal", "cloud"],
  [/\b(networks?|networking|cn)\b/, "teal", "network"],
  [/\b(data science|statistics?|statistical|probability)\b/, "indigo", "chart-scatter"],
  [/\b(calculus|algebra|discrete|dm)\b/, "indigo", "sigma"],
  [/\bgeometry\b/, "indigo", "shapes"],
  [/\b(math\w*|numerical)\b/, "indigo", "calculator"],
  [/\b(communication skills?|technical communication)\b/, "violet", "message-square"],
  [/\b(programming|pps|python|java|oop|oops)\b/, "teal", "terminal"],
  [/\b(software|code|web)\b/, "teal", "code"],
  [/\b(signals?|communication systems?|communications?)\b/, "sky", "audio-waveform"],
  [/\b(electronics?|digital|circuits?|ece|vlsi)\b/, "sky", "circuit-board"],
  [/\b(electrical|electric|electricity|power|bee|ee)\b/, "sky", "zap"],
  [/\b(comput\w*|microprocessors?|microcontrollers?|processors?|cse|co)\b/, "teal", "cpu"],
  [/\bthermo\w*/, "amber", "thermometer"],
  [/\b(mechan\w*|bme)\b/, "amber", "wrench"],
  [/\bmachines?\b/, "amber", "cog"],
  [/\b(workshop|manufactur\w*)\b/, "amber", "hammer"],
  [/\b(civil|structural|construction)\b/, "amber", "hard-hat"],
  [/\bsurvey\w*/, "amber", "ruler"],
  [/\b(graphics?|drawing|drafting)\b/, "amber", "drafting-compass"],
  [/\bphysics\b/, "cyan", "atom"],
  [/\bchem\w*/, "emerald", "flask-conical"],
  [/\b(genetics?|dna|biotech\w*)\b/, "emerald", "dna"],
  [/\bmicrobiology\b/, "emerald", "microscope"],
  [/\b(medical|medicine)\b/, "emerald", "stethoscope"],
  [/\b(bio\w*|environment\w*)\b/, "emerald", "leaf"],
  [/\b(geography|geology)\b/, "emerald", "globe"],
  [/\b(english|languages?)\b/, "violet", "languages"],
  [/\bliterature\b/, "violet", "library"],
  [/\b(nss|social)\b/, "violet", "users"],
  [/\b(psychology|philosophy)\b/, "violet", "brain"],
  [/\b(ethics|law)\b/, "violet", "scale"],
  [/\b(constitution|history)\b/, "violet", "landmark"],
  [/\b(econom\w*|management|accounting|business)\b/, "violet", "trending-up"],
  [/\b(entrepreneur\w*|innovation)\b/, "violet", "lightbulb"],
  [/\bdesign\b/, "violet", "palette"],
  [/\b(labs?|laboratory)\b/, "slate", "beaker"],
];

const deriveDesign = (slug: string, name?: string) => {
  for (const value of [name, slug]) {
    if (!value) continue;
    const words = value.toLowerCase().replace(/[^a-z0-9]+/g, " ");
    const rule = COURSE_RULES.find(([pattern]) => pattern.test(words));
    if (rule) return { theme: THEMES_BY_KEY.get(rule[1])!, iconKey: rule[2] };
  }
  return { theme: DEFAULT_THEME, iconKey: DEFAULT_ICON_KEY };
};

const asLayout = (value: string | null | undefined): CardLayoutKey | undefined =>
  value && LAYOUT_KEYS.has(value) ? (value as CardLayoutKey) : undefined;

const asPattern = (value: string | null | undefined): CardPatternKey | undefined =>
  value && PATTERN_KEYS.has(value) ? (value as CardPatternKey) : undefined;

const asSpan = (value: string | null | undefined): CardSpanKey | undefined =>
  value && SPAN_KEYS.has(value) ? (value as CardSpanKey) : undefined;

/** Resolves a design from a slug plus (possibly partial) saved values. Never throws. */
export const resolveDesign = (slug: string, saved: SubjectDesignSource | SubjectDesignInput): ResolvedSubjectDesign => {
  const derived = deriveDesign(slug, "name" in saved ? saved.name : undefined);
  const theme = (saved.card_theme ? THEMES_BY_KEY.get(saved.card_theme) : undefined) ?? derived.theme;
  const iconKey = (saved.card_icon && ICONS_BY_KEY.has(saved.card_icon) ? saved.card_icon : undefined) ?? derived.iconKey;
  const badge = saved.card_badge?.trim();

  return {
    theme,
    iconKey,
    Icon: ICONS_BY_KEY.get(iconKey)?.icon ?? BookOpen,
    layout: asLayout(saved.card_layout) ?? "classic",
    pattern: asPattern(saved.card_pattern) ?? "none",
    badge: badge ? badge : null,
    span: asSpan(saved.card_span) ?? "normal",
  };
};

export const resolveSubjectDesign = (subject: SubjectDesignSource): ResolvedSubjectDesign =>
  resolveDesign(subject.slug, subject);

/** Pulls the editable values out of a subject row, for the admin designer's form state. */
export const designInputFromSubject = (subject: SubjectDesignSource): SubjectDesignInput => ({
  card_theme: subject.card_theme ?? null,
  card_icon: subject.card_icon ?? null,
  card_layout: subject.card_layout ?? null,
  card_pattern: subject.card_pattern ?? null,
  card_badge: subject.card_badge ?? null,
  card_span: subject.card_span ?? null,
});

/** True once an admin has saved at least one choice — drives the "Custom" vs "Auto" tag. */
export const hasCustomDesign = (subject: SubjectDesignSource) =>
  Boolean(
    subject.card_theme ||
      subject.card_icon ||
      subject.card_layout ||
      subject.card_pattern ||
      subject.card_badge ||
      subject.card_span,
  );

/** Grid class for a card's width. Kept here so the grid and the preview cannot disagree. */
export const spanClass = (span: CardSpanKey) => (span === "wide" ? "sm:col-span-2" : "");
