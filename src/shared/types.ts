export const STATUSES = ["idea", "ready", "doing", "blocked", "done"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<Status, string> = {
  idea: "Ideas",
  ready: "Ready",
  doing: "In progress",
  blocked: "Blocked",
  done: "Done",
};

export const POINTS = [1, 2, 3, 5, 8, 13] as const;

export const PAINTS = [
  "ochre", "clay", "rose", "lilac", "denim", "sky", "teal", "fern", "sage", "putty",
] as const;
export type Paint = (typeof PAINTS)[number];

export interface Room {
  id: string;
  name: string;
  paint: Paint;
  /** What projects in this room start from, until they have a layout of their own. */
  space?: Space;
}

export interface Card {
  id: string;
  title: string;
  description: string;
  roomId: string;
  points: number;
  status: Status;
  /** Position within its column. Renumbered from 0 on every move. */
  order: number;
  blockedReason: string;
  createdAt: string;
  /** When the card entered its current column. */
  statusAt: string;
  /** Derived from the thread, so the board can render without loading threads. */
  comments: number;
  cover: string | null;
  /** Derived from the to-do list. Missing on cards without one. */
  todo?: { done: number; total: number };
}

export interface Board {
  nextId: number;
  rooms: Room[];
  cards: Card[];
}

export interface Image {
  key: string;
  width: number;
  height: number;
}

/** A snapshot taken when the comment was posted. Never re-fetched. */
export interface LinkPreview {
  url: string;
  site: string;
  title: string;
  description: string;
  price: string;
  image: string | null;
  capturedAt: string;
  /** False when the site could not be read, and only the address is known. */
  captured: boolean;
}

export const REACTIONS = ["heart", "star", "thinking"] as const;
export type Reaction = (typeof REACTIONS)[number];

/** Stands in for a device that has not been given a name. */
export const NOBODY = "Someone";

/** A one-line comment under a picture or a post. */
export interface Reply {
  id: string;
  /** Empty when it was written before times were kept. */
  at: string;
  author: string;
  body: string;
  /** When it was last reworded. */
  edited?: string;
}

/** Anything people can react to and comment on. */
export interface Respondable {
  /** Who reacted, by name. */
  marks?: Partial<Record<Reaction, string[]>>;
  replies?: Reply[];
}

export interface Comment extends Respondable {
  kind: "comment";
  id: string;
  at: string;
  author: string;
  body: string;
  /** When it was last reworded. */
  edited?: string;
  images: Image[];
  links: LinkPreview[];
}

export interface Move {
  kind: "move";
  id: string;
  at: string;
  from: Status;
  to: Status;
  author?: string;
}

export type Entry = Comment | Move;
export interface Thread {
  entries: Entry[];
}

/** A picture in the mock-ups or the mood board. Ours to keep, wherever it came from. */
export interface Picture extends Image, Respondable {
  id: string;
  title: string;
  /** The page it was pulled from, or empty for an upload. */
  source: string;
}

export interface Todo {
  id: string;
  text: string;
  done: boolean;
}

/** Mock-ups are pictures of the whole room, made or generated. Pictures in the thread are not mock-ups. */
export type Section = "mockups" | "mood";

export const TINTS = ["white", "cream", "charcoal", "orange", ...PAINTS] as const;
export type Tint = (typeof TINTS)[number];

export const SHAPES = ["box", "drawers", "shelves", "cushion", "sofabed", "door", "window", "ring", "bike", "pegboard", "roll"] as const;
export type Shape = (typeof SHAPES)[number];

/** A wall-hung sofa bed: out of the way, folded to sit on, or flat on the floor. */
export const STAGES = ["wall", "sofa", "bed"] as const;
export type Stage = (typeof STAGES)[number];
/** Sizes for a 135 x 200 mattress on a 180 rail. The hanging height allows for the rail near the ceiling. */
const STAGE_SIZE: Record<Stage, { width: number; depth: number; height: number; up: number }> = {
  wall: { width: 180, depth: 16, height: 200, up: 15 },
  sofa: { width: 180, depth: 74, height: 79, up: 0 },
  bed: { width: 135, depth: 200, height: 12, up: 0 },
};

export const FINISHES = [
  "plain", "plaster", "oak", "walnut", "parquet", "linen", "jute", "metro", "square", "zellige", "checker", "terrazzo",
] as const;
export type Finish = (typeof FINISHES)[number];

export interface Surface {
  finish: Finish;
  tint: Tint;
}

/** Something standing in the room. Centimetres, measured from the back left corner. */
export interface Block {
  id: string;
  name: string;
  shape: Shape;
  finish: Finish;
  paint: Tint;
  /** Which way the front faces: 0 is towards the viewer, then anticlockwise. */
  turn: number;
  /** How many drawers or rows of shelves. */
  parts: number;
  /** Drawers: the gap either side of each one. */
  margin: number;
  /** Drawers: how far they are pulled out. */
  open: number;
  /** Shelves: show books on them. */
  filled: boolean;
  /** Sofa bed: how it is set up. */
  stage: Stage;
  /** Door: hinged on the right, seen from inside the room. */
  flip: boolean;
  width: number;
  depth: number;
  height: number;
  left: number;
  back: number;
  /** Height off the floor, for shelves and wall units. */
  up: number;
}

export interface Space {
  width: number;
  depth: number;
  height: number;
  walls: Surface;
  floor: Surface;
  blocks: Block[];
  /** Nothing can be moved until it is unlocked. */
  locked?: boolean;
  /** The saved version this was last saved as or opened from. */
  version?: string;
}

/** A design kept under a name. It never changes: carrying on from it changes only the working design. */
export interface Version {
  id: string;
  name: string;
  at: string;
  author: string;
  /** The version it was made from. */
  from?: string;
  space: Space;
}

/** Rooms saved before finishes existed lack the newer fields. */
export const BLOCK_DEFAULTS = { shape: "box", finish: "plain", turn: 0, parts: 2, margin: 5, open: 0, filled: true, stage: "sofa", flip: false } as const;
export const SPACE_DEFAULTS: { walls: Surface; floor: Surface } = {
  walls: { finish: "plain", tint: "white" }, floor: { finish: "oak", tint: "white" },
};
export const upgradeSpace = (space: Space): Space => ({
  ...SPACE_DEFAULTS, locked: false, ...space, blocks: space.blocks.map((b) => ({ ...BLOCK_DEFAULTS, ...b })),
});

/** Sets up a sofa bed another way, keeping its back to the same bit of wall. */
export function setStage(b: Block, stage: Stage): Block {
  const size = STAGE_SIZE[stage];
  const sideways = b.turn % 180 !== 0;
  const width = sideways ? size.depth : size.width;
  const depth = sideways ? size.width : size.depth;
  const along = (at: number, old: number, now: number) => Math.max(0, at + (old - now) / 2);
  const far = (at: number, old: number, now: number) => Math.max(0, at + old - now);
  return {
    ...b, stage, width, depth, height: size.height, up: size.up,
    left: sideways ? (b.turn === 270 ? far(b.left, b.width, width) : b.left) : along(b.left, b.width, width),
    back: sideways ? along(b.back, b.depth, depth) : b.turn === 180 ? far(b.back, b.depth, depth) : b.back,
  };
}

export interface Plan {
  mockups: Picture[];
  mood: Picture[];
  /** This project's own layout, or null while it follows its room. */
  space: Space | null;
  todos: Todo[];
  versions: Version[];
}

/** Brings a saved plan up to date: to-dos came later, and pictures once had unnamed reactions and a single note. */
export function upgradePlan(saved: Omit<Plan, "todos" | "versions"> & { todos?: Todo[]; versions?: Version[] }): Plan {
  const mood = saved.mood.map((p) => {
    const { reactions, note, ...picture } = p as Picture & { reactions?: Reaction[]; note?: string };
    if (reactions?.length) picture.marks = { ...Object.fromEntries(reactions.map((r) => [r, [NOBODY]])), ...picture.marks };
    if (note) picture.replies = [{ id: "note", at: "", author: NOBODY, body: note }, ...(picture.replies ?? [])];
    return picture;
  });
  return { ...saved, mood, todos: saved.todos ?? [], versions: saved.versions ?? [] };
}

/** Sent to every open page after a change. */
export interface LiveEvent {
  /** The card that changed, or null for a new card or a change to rooms. */
  card: string | null;
  /** The page that made the change. */
  from: string;
}

/** A pin offered from a Pinterest board, not yet copied. */
export interface PinChoice {
  url: string;
  image: string;
  title: string;
}

export const LIMITS = {
  pictures: 120,
  reply: 300,
  replies: 60,
  versions: 30,
  versionName: 60,
  todos: 100,
  todo: 200,
  blocks: 40,
  centimetres: 3000,
  title: 160,
  description: 5000,
  body: 5000,
  author: 40,
  room: 40,
  reason: 200,
  imagesPerComment: 8,
  linksPerComment: 3,
  imageBytes: 8 * 1024 * 1024,
} as const;

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/** Finds http(s) links in text, dropping sentence punctuation that trails them. */
export function findUrls(text: string): string[] {
  const out: string[] = [];
  for (const [raw] of text.matchAll(URL_RE)) {
    let url = raw.replace(/[.,;:!?]+$/, "");
    while (url.endsWith(")") && url.split(")").length > url.split("(").length) {
      url = url.slice(0, -1).replace(/[.,;:!?]+$/, "");
    }
    if (URL.canParse(url) && !out.includes(url)) out.push(url);
  }
  return out;
}
