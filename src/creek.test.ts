import { describe, expect, it } from 'vitest';
import {
  BLACK,
  BOTH,
  NO_CLUE,
  RULE_SETS,
  WHITE,
  buildModel,
  countSolutionsPropagating,
  findFlipCertificate,
  firstDeduction,
  fixpoint,
  fixpointMasked,
  initialCand,
  isSolved,
  maskFor,
  reduceRows,
  solveByScan,
  solveFrom,
  validate,
  vertexCount,
  vertexId,
  violations,
  windowsOf,
} from './creek';
import type { Puzzle } from './creek';
import { countBrute, enumerateConfigs, strip1Count, strip2Count } from './brute';
import {
  clueCount,
  eraseInterior,
  eraseRandom,
  eraseRing,
  fromJSON,
  growAnswer,
  mulberry32,
  puzzleFrom,
  toJSON,
} from './generate';
import type { PuzzleJSON } from './generate';
import bankRaw from './puzzles.json';

const bank = bankRaw as unknown as Record<string, PuzzleJSON[]>;

const solvesAt = (p: Puzzle, level: number): boolean => {
  const model = buildModel(p);
  const cand = initialCand(p);
  return fixpoint(model, cand, level) && isSolved(cand) && validate(p, cand).ok;
};

describe('geometry', () => {
  it('gives each corner the cells that touch it', () => {
    const wins = windowsOf(4, 3);
    expect(wins.length).toBe(vertexCount(4, 3));
    expect(wins[vertexId(0, 0, 4)].length).toBe(1); // corner of the paper
    expect(wins[vertexId(0, 2, 4)].length).toBe(2); // top edge
    expect(wins[vertexId(2, 2, 4)].length).toBe(4); // interior
    expect(wins[vertexId(3, 4, 4)].length).toBe(1); // opposite corner
  });
});

describe('the closed form', () => {
  it('reproduces the answer from a fully clued board, every time', () => {
    const rng = mulberry32(101);
    for (const [w, h] of [
      [6, 6],
      [8, 8],
      [7, 5],
      [10, 10],
    ]) {
      for (let t = 0; t < 40; t++) {
        const cells = growAnswer(w, h, rng, 0.2 + 0.6 * (t / 40), 1 + (t % 3));
        const puzzle = puzzleFrom(w, h, cells);
        const scan = solveByScan(puzzle);
        expect(scan).not.toBeNull();
        expect(Array.from(scan!)).toEqual(Array.from(cells));
      }
    }
  });

  it('is what `count` alone rediscovers: full disclosure never needs another rule', () => {
    const rng = mulberry32(202);
    for (const n of [6, 8, 10]) {
      for (let t = 0; t < 30; t++) {
        const cells = growAnswer(n, n, rng, 0.45, 1 + (t % 3));
        const puzzle = puzzleFrom(n, n, cells);
        expect(solvesAt(puzzle, 0)).toBe(true);
      }
    }
  });

  it('refuses a clue field that no board produces', () => {
    const clues = new Int8Array(vertexCount(2, 2)).fill(0);
    clues[vertexId(0, 0, 2)] = 1; // corner says shaded…
    clues[vertexId(0, 1, 2)] = 0; // …its neighbour says the pair holds none
    expect(solveByScan({ w: 2, h: 2, clues })).toBeNull();
  });

  it('is injective on every board of a small grid', () => {
    for (const [w, h] of [
      [3, 3],
      [4, 3],
    ]) {
      const seen = new Set<string>();
      const nc = w * h;
      for (let m = 0; m < 1 << nc; m++) {
        const cells = new Uint8Array(nc);
        for (let k = 0; k < nc; k++) cells[k] = m & (1 << k) ? BLACK : WHITE;
        const key = Array.from(puzzleFrom(w, h, cells).clues).join(',');
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
      expect(seen.size).toBe(1 << nc);
    }
  });
});

describe('the clue system as linear algebra', () => {
  it('has full rank when every corner is numbered', () => {
    const rng = mulberry32(303);
    for (const [w, h] of [
      [4, 4],
      [6, 6],
      [7, 4],
    ]) {
      const cells = growAnswer(w, h, rng, 0.45);
      expect(buildModel(puzzleFrom(w, h, cells)).rank).toBe(w * h);
    }
  });

  it('loses exactly w+h−1 dimensions when the border ring is rubbed out', () => {
    const rng = mulberry32(404);
    for (const [w, h] of [
      [4, 4],
      [5, 5],
      [6, 6],
      [8, 8],
      [7, 5],
      [9, 6],
    ]) {
      const cells = growAnswer(w, h, rng, 0.45);
      const model = buildModel(eraseRing(puzzleFrom(w, h, cells)));
      expect(w * h - model.rank).toBe(w + h - 1);
    }
  });

  it('reduces rows that the true answer still satisfies', () => {
    const rng = mulberry32(505);
    for (let t = 0; t < 30; t++) {
      const cells = growAnswer(7, 7, rng, 0.45, 2);
      const puzzle = eraseRandom(puzzleFrom(7, 7, cells), rng, 0.6);
      const { rows } = reduceRows(7, 7, puzzle.clues);
      for (const row of rows) {
        let sum = 0;
        for (let i = 0; i < row.cols.length; i++) sum += row.coef[i] * (cells[row.cols[i]] === BLACK ? 1 : 0);
        expect(sum).toBe(row.rhs);
      }
    }
  });
});

describe('the rule ladder', () => {
  it('never deletes the true answer, at any rung', () => {
    const rng = mulberry32(606);
    for (const n of [6, 8]) {
      for (let t = 0; t < 40; t++) {
        const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
        const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, 0.3 + 0.5 * (t / 40));
        for (const mask of [1, 2, 4, 8, 16, 31]) {
          const cand = Uint8Array.from(cells);
          expect(fixpointMasked(buildModel(puzzle), cand, mask)).toBe(true);
          expect(Array.from(cand)).toEqual(Array.from(cells));
        }
      }
    }
  });

  it('is monotone: a higher rung never decides fewer cells', () => {
    const rng = mulberry32(707);
    for (let t = 0; t < 40; t++) {
      const puzzle = eraseRandom(puzzleFrom(8, 8, growAnswer(8, 8, rng, 0.42, 2)), rng, 0.55);
      const model = buildModel(puzzle);
      let previous = -1;
      for (let level = 0; level < RULE_SETS.length; level++) {
        const cand = initialCand(puzzle);
        expect(fixpoint(model, cand, level)).toBe(true);
        const decided = cand.reduce((s, v) => s + (v !== BOTH ? 1 : 0), 0);
        expect(decided).toBeGreaterThanOrEqual(previous);
        previous = decided;
      }
    }
  });

  it('agrees with the raw engine on how many solutions a board has', () => {
    const rng = mulberry32(808);
    let checked = 0;
    for (let t = 0; t < 120; t++) {
      const cells = growAnswer(5, 5, rng, 0.4 + 0.2 * (t % 3), 1 + (t % 3));
      const puzzle = eraseRandom(puzzleFrom(5, 5, cells), rng, 0.35 + 0.12 * (t % 5));
      const brute = countBrute(puzzle, 3);
      const model = buildModel(puzzle);
      for (let level = 0; level < RULE_SETS.length; level++) {
        expect(countSolutionsPropagating(model, level, 3).count).toBe(brute.count);
      }
      checked++;
    }
    expect(checked).toBe(120);
  });

  it('hands out one proved cell at a time', () => {
    const puzzle = fromJSON(bank['6'].find((b) => b.grade === 'probe')!);
    const model = buildModel(puzzle);
    const cand = initialCand(puzzle);
    let steps = 0;
    for (;;) {
      const d = firstDeduction(model, cand, 4);
      if (!d) break;
      expect(cand[d.cell]).toBe(BOTH);
      cand[d.cell] = d.color;
      steps++;
      expect(steps).toBeLessThan(400);
    }
    expect(isSolved(cand)).toBe(true);
    expect(validate(puzzle, cand).ok).toBe(true);
  });
});

describe('the validator', () => {
  it('rejects a broken number and a stranded creek', () => {
    const rng = mulberry32(909);
    const cells = growAnswer(6, 6, rng, 0.4);
    const puzzle = puzzleFrom(6, 6, cells);
    expect(validate(puzzle, cells).ok).toBe(true);
    const flipped = Uint8Array.from(cells);
    flipped[0] = flipped[0] === BLACK ? WHITE : BLACK;
    expect(validate(puzzle, flipped).ok).toBe(false);

    // A board with two separate white cells breaks the creek rule even when
    // every number checks out, because the numbers came from that board.
    const island = new Uint8Array(9).fill(BLACK);
    island[0] = WHITE;
    island[8] = WHITE;
    const p2 = puzzleFrom(3, 3, island);
    expect(validate(p2, island).ok).toBe(false);
  });

  it('flags impossible corners and stranded white in the UI feedback', () => {
    const clues = new Int8Array(vertexCount(3, 3)).fill(NO_CLUE);
    clues[vertexId(0, 0, 3)] = 1;
    const cells = new Uint8Array(9).fill(WHITE);
    const v = violations({ w: 3, h: 3, clues }, cells);
    expect(v.vertices).toEqual([vertexId(0, 0, 3)]);
    const split = new Uint8Array(9).fill(BLACK);
    split[0] = WHITE;
    split[8] = WHITE;
    expect(violations({ w: 3, h: 3, clues: new Int8Array(vertexCount(3, 3)).fill(NO_CLUE) }, split).stranded.length).toBe(2);
  });
});

describe('the kernel catalogue', () => {
  it('explains every ambiguous border-erased board it is asked about', () => {
    const rng = mulberry32(1111);
    let ambiguous = 0;
    let explained = 0;
    for (const n of [5, 6]) {
      for (let t = 0; t < 60; t++) {
        const cells = growAnswer(n, n, rng, 0.4 + 0.15 * (t % 3), 1 + (t % 3));
        const puzzle = eraseRing(puzzleFrom(n, n, cells));
        const count = countSolutionsPropagating(buildModel(puzzle), 3, 2).count;
        if (count > 1) {
          ambiguous++;
          if (findFlipCertificate(puzzle, cells)) explained++;
        } else {
          expect(findFlipCertificate(puzzle, cells)).toBeNull();
        }
      }
    }
    expect(ambiguous).toBeGreaterThan(0);
    expect(explained).toBe(ambiguous);
  });

  it('never fires on a board with one solution', () => {
    const rng = mulberry32(1212);
    for (let t = 0; t < 40; t++) {
      const cells = growAnswer(7, 7, rng, 0.42, 2);
      const puzzle = eraseInterior(puzzleFrom(7, 7, cells), rng, 6);
      if (countSolutionsPropagating(buildModel(puzzle), 3, 2).count === 1) {
        expect(findFlipCertificate(puzzle, cells)).toBeNull();
      }
    }
  });

  it('produces a genuine second solution when it fires', () => {
    const rng = mulberry32(1313);
    let fired = 0;
    for (let t = 0; t < 120 && fired < 5; t++) {
      const cells = growAnswer(6, 6, rng, 0.45, 1 + (t % 3));
      const puzzle = eraseRing(puzzleFrom(6, 6, cells));
      const cert = findFlipCertificate(puzzle, cells);
      if (!cert) continue;
      fired++;
      const other = Uint8Array.from(cells);
      for (const k of cert.cells) other[k] = other[k] === BLACK ? WHITE : BLACK;
      expect(validate(puzzle, other).ok).toBe(true);
      expect(Array.from(other)).not.toEqual(Array.from(cells));
    }
    expect(fired).toBeGreaterThan(0);
  });
});

describe('the census', () => {
  it('matches the closed form on a 1×m strip', () => {
    for (let m = 1; m <= 8; m++) expect(enumerateConfigs(m, 1)).toBe(strip1Count(m));
  });

  it('matches the transfer matrix on a 2×m strip', () => {
    for (let m = 1; m <= 10; m++) expect(enumerateConfigs(m, 2)).toBe(strip2Count(m));
  });

  it('counts the small square boards', () => {
    expect(enumerateConfigs(1, 1)).toBe(2);
    expect(enumerateConfigs(2, 2)).toBe(14);
    expect(enumerateConfigs(3, 3)).toBe(219);
    expect(enumerateConfigs(4, 4)).toBe(11507);
  });
});

describe('the generator', () => {
  it('always produces a legal answer, at every density and shape', () => {
    const rng = mulberry32(1414);
    for (const n of [4, 6, 9]) {
      for (let t = 0; t < 60; t++) {
        const shade = t / 60;
        const cells = growAnswer(n, n, rng, shade, 1 + (t % 4));
        const clueless: Puzzle = { w: n, h: n, clues: new Int8Array(vertexCount(n, n)).fill(NO_CLUE) };
        expect(validate(clueless, cells).ok).toBe(true);
      }
    }
  });

  it('hits the requested shading density', () => {
    const rng = mulberry32(1515);
    for (const shade of [0.2, 0.45, 0.7]) {
      const cells = growAnswer(12, 12, rng, shade);
      const black = cells.reduce((s, v) => s + (v === BLACK ? 1 : 0), 0);
      expect(Math.abs(black / 144 - shade)).toBeLessThan(0.02);
    }
  });

  it('round-trips a puzzle through JSON', () => {
    const rng = mulberry32(1616);
    const puzzle = eraseRandom(puzzleFrom(6, 6, growAnswer(6, 6, rng, 0.45)), rng, 0.6);
    const back = fromJSON(toJSON(puzzle, 'probe'));
    expect(Array.from(back.clues)).toEqual(Array.from(puzzle.clues));
  });
});

describe('the shipped bank', () => {
  const entries = Object.entries(bank);

  it('fills every size and grade', () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const [, list] of entries) {
      for (const grade of RULE_SETS) {
        expect(list.filter((b) => b.grade === grade).length).toBeGreaterThan(0);
      }
    }
  });

  it('ships boards that are solvable exactly at their grade', () => {
    for (const [, list] of entries) {
      for (const json of list) {
        const puzzle = fromJSON(json);
        const level = RULE_SETS.indexOf(json.grade as (typeof RULE_SETS)[number]);
        expect(solvesAt(puzzle, level)).toBe(true);
        if (level > 0) expect(solvesAt(puzzle, level - 1)).toBe(false);
      }
    }
  });

  it('ships boards with exactly one solution, re-proved by search', () => {
    for (const [, list] of entries) {
      for (const json of list) {
        const puzzle = fromJSON(json);
        const r = countSolutionsPropagating(buildModel(puzzle), 3, 3, undefined, 200_000);
        expect(r.aborted).toBe(false);
        expect(r.count).toBe(1);
      }
    }
  });

  it('ships boards the solver can finish from an empty grid', () => {
    for (const [, list] of entries) {
      for (const json of list) {
        const puzzle = fromJSON(json);
        const answer = solveFrom(buildModel(puzzle), initialCand(puzzle));
        expect(answer).not.toBeNull();
        expect(validate(puzzle, answer!).ok).toBe(true);
      }
    }
  });

  it('leaves most of the lattice blank', () => {
    for (const [size, list] of entries) {
      const n = Number(size);
      for (const json of list) {
        expect(clueCount(fromJSON(json))).toBeLessThan(vertexCount(n, n));
      }
    }
  });
});

describe('probe and uniqueness', () => {
  it('finish together on the boards it is asked about', () => {
    const rng = mulberry32(1717);
    let checked = 0;
    for (const n of [5, 6]) {
      for (let t = 0; t < 50; t++) {
        const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
        const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, 0.45 + 0.1 * (t % 4));
        const model = buildModel(puzzle);
        const probeDone = solvesAt(puzzle, 4);
        const unique = countSolutionsPropagating(model, 3, 2).count === 1;
        if (probeDone) expect(unique).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(100);
  });
});

describe('maskFor', () => {
  it('turns a level into the cumulative ladder', () => {
    expect(maskFor(0)).toBe(1);
    expect(maskFor(4)).toBe(31);
  });
});
