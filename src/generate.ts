// Board generation.
//
// A Creek answer is any shading whose *unshaded* cells are connected, so
// the sampler builds the white creek instead of searching for one: pick a
// start cell, then repeatedly absorb a random cell from the frontier of
// what is already white. The frontier is non-empty until the white set is
// the whole board, so the growth can never dead-end, never rejects, never
// restarts — the answer space is reachable by construction.
//
// Three dials:
//
//   shade       what fraction of the board is shaded, i.e. how thin the
//               creek is. The answer's dial.
//   tournament  how the frontier is picked. Sampling t candidates and
//               keeping the one with the fewest white neighbours grows
//               tendrils instead of blobs — the same white *area* laid out
//               as a winding creek rather than a lake, which is a shape
//               dial with no effect on the clue budget.
//   keep        which corners keep their number. The setter's dial, and
//               the only one that can make the puzzle hard at all, since
//               a fully clued board has a closed-form answer.

import { NO_CLUE, Puzzle, BLACK, WHITE, cellId, vertexCount, vertexId, windowsOf } from './creek';

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled<T>(xs: T[], rng: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = (rng() * (i + 1)) | 0;
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * A random legal answer: grow one connected white set to the target size,
 * shade everything else. Total, deterministic per rng, no rejection.
 */
export function growAnswer(w: number, h: number, rng: () => number, shade = 0.45, tournament = 1): Uint8Array {
  const nc = w * h;
  const cells = new Uint8Array(nc).fill(BLACK);
  const target = Math.max(0, Math.min(nc, Math.round((1 - shade) * nc)));
  if (target === 0) return cells;
  const nbrs: number[][] = [];
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const ns: number[] = [];
      if (r > 0) ns.push(cellId(r - 1, c, w));
      if (r + 1 < h) ns.push(cellId(r + 1, c, w));
      if (c > 0) ns.push(cellId(r, c - 1, w));
      if (c + 1 < w) ns.push(cellId(r, c + 1, w));
      nbrs.push(ns);
    }
  }
  const start = (rng() * nc) | 0;
  cells[start] = WHITE;
  let size = 1;
  const frontier = new Set<number>(nbrs[start]);
  const whiteNbrs = (k: number): number => nbrs[k].reduce((s, y) => s + (cells[y] === WHITE ? 1 : 0), 0);
  while (size < target && frontier.size) {
    const list = [...frontier];
    let pick = list[(rng() * list.length) | 0];
    for (let t = 1; t < tournament; t++) {
      const other = list[(rng() * list.length) | 0];
      if (whiteNbrs(other) < whiteNbrs(pick)) pick = other;
    }
    frontier.delete(pick);
    cells[pick] = WHITE;
    size++;
    for (const y of nbrs[pick]) if (cells[y] === BLACK) frontier.add(y);
  }
  return cells;
}

/** The full-disclosure puzzle: every corner numbered. */
export function puzzleFrom(w: number, h: number, cells: ArrayLike<number>): Puzzle {
  const wins = windowsOf(w, h);
  const clues = new Int8Array(wins.length);
  for (let v = 0; v < wins.length; v++) {
    let black = 0;
    for (const k of wins[v]) if (cells[k] === BLACK) black++;
    clues[v] = black;
  }
  return { w, h, clues };
}

export const clonePuzzle = (p: Puzzle): Puzzle => ({ w: p.w, h: p.h, clues: Int8Array.from(p.clues) });

/** Keep each number with probability `keep`. */
export function eraseRandom(puzzle: Puzzle, rng: () => number, keep: number): Puzzle {
  const out = clonePuzzle(puzzle);
  for (let v = 0; v < out.clues.length; v++) if (rng() >= keep) out.clues[v] = NO_CLUE;
  return out;
}

/** Erase exactly the outer ring of corners — the ones the scan is anchored on. */
export function eraseRing(puzzle: Puzzle): Puzzle {
  const { w, h } = puzzle;
  const out = clonePuzzle(puzzle);
  for (let i = 0; i <= h; i++) {
    for (let j = 0; j <= w; j++) {
      if (i === 0 || j === 0 || i === h || j === w) out.clues[vertexId(i, j, w)] = NO_CLUE;
    }
  }
  return out;
}

/** Erase `count` numbers drawn only from the interior of the lattice. */
export function eraseInterior(puzzle: Puzzle, rng: () => number, count: number): Puzzle {
  const { w, h } = puzzle;
  const out = clonePuzzle(puzzle);
  const inner: number[] = [];
  for (let i = 1; i < h; i++) for (let j = 1; j < w; j++) inner.push(vertexId(i, j, w));
  for (const v of shuffled(inner, rng).slice(0, count)) out.clues[v] = NO_CLUE;
  return out;
}

export const clueCount = (puzzle: Puzzle): number => {
  let n = 0;
  for (const c of puzzle.clues) if (c !== NO_CLUE) n++;
  return n;
};

export interface RawBoard {
  puzzle: Puzzle;
  cells: Uint8Array;
}

/** The raw generator stream: unfiltered by uniqueness or by difficulty. */
export function generateRaw(
  w: number,
  h: number,
  rng: () => number,
  keep = 1.0,
  shade = 0.45,
  tournament = 1,
): RawBoard {
  const cells = growAnswer(w, h, rng, shade, tournament);
  const full = puzzleFrom(w, h, cells);
  return { puzzle: keep >= 1 ? full : eraseRandom(full, rng, keep), cells };
}

// ---------------------------------------------------------------------------
// JSON round-trip for the shipped bank
// ---------------------------------------------------------------------------

export interface PuzzleJSON {
  w: number;
  h: number;
  /** One entry per lattice vertex, row-major: -1 for blank, 0…4 for a number. */
  clues: number[];
  grade: string;
}

export function toJSON(puzzle: Puzzle, grade: string): PuzzleJSON {
  return { w: puzzle.w, h: puzzle.h, clues: Array.from(puzzle.clues), grade };
}

export function fromJSON(json: PuzzleJSON): Puzzle {
  const clues = Int8Array.from(json.clues);
  if (clues.length !== vertexCount(json.w, json.h)) throw new Error('creek: bad puzzle JSON');
  return { w: json.w, h: json.h, clues };
}
