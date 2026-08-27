// Bank generation.
//
//   npm run generate
//
// Start from full disclosure — every corner numbered — which is always
// solvable by `count` alone and always unique (the closed form). Then rub
// numbers out, in random order, keeping each erasure that leaves the target
// rule set still able to finish the board without guessing. What survives is
// a locally minimal clue set for that level: put any of the erased numbers
// back and it stays solvable, take any remaining one away and it stops.
//
// Every board is then re-checked for uniqueness by the searching engine,
// even though "solvable without guessing" already implies it.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { NO_CLUE, RULE_SETS, buildModel, countSolutionsPropagating, fixpoint, initialCand, isSolved, validate } from '../src/creek';
import type { Puzzle } from '../src/creek';
import { clueCount, growAnswer, mulberry32, puzzleFrom, shuffled, toJSON } from '../src/generate';
import type { PuzzleJSON } from '../src/generate';

const ALL_SIZES = [6, 8, 10];
const SIZES = process.env.ONLY ? [Number(process.env.ONLY)] : ALL_SIZES;
const PER_BUCKET = Number(process.env.PER_BUCKET ?? 5);
const ATTEMPTS = Number(process.env.ATTEMPTS ?? 400);
const GUESS_CAP = Number(process.env.GUESS_CAP ?? 200_000);

const solvesAt = (p: Puzzle, level: number): boolean => {
  const model = buildModel(p);
  const cand = initialCand(p);
  return fixpoint(model, cand, level) && isSolved(cand) && validate(p, cand).ok;
};

const gradeOf = (p: Puzzle): number => {
  for (let level = 0; level < RULE_SETS.length; level++) if (solvesAt(p, level)) return level;
  return -1;
};

const isUnique = (p: Puzzle): boolean => {
  const r = countSolutionsPropagating(buildModel(p), 3, 2, undefined, GUESS_CAP);
  return !r.aborted && r.count === 1;
};

/** Rub out numbers while `target` still finishes the board. */
function thin(p: Puzzle, rng: () => number, target: number): void {
  const printed: number[] = [];
  for (let v = 0; v < p.clues.length; v++) if (p.clues[v] !== NO_CLUE) printed.push(v);
  for (const v of shuffled(printed, rng)) {
    const saved = p.clues[v];
    p.clues[v] = NO_CLUE;
    if (!solvesAt(p, target)) p.clues[v] = saved;
  }
}

const bankPath: URL | string = process.env.OUT ?? new URL('../src/puzzles.json', import.meta.url);
const bank: Record<string, PuzzleJSON[]> = existsSync(bankPath) ? JSON.parse(readFileSync(bankPath as never, 'utf8')) : {};
const rng = mulberry32(process.env.SEED ? Number(process.env.SEED) : 0xc7331);

for (const n of SIZES) {
  const buckets: Puzzle[][] = RULE_SETS.map(() => []);
  let attempts = 0;
  let target = 0;
  while (buckets.some((b) => b.length < PER_BUCKET) && attempts < ATTEMPTS) {
    attempts++;
    do {
      target = (target + 1) % RULE_SETS.length;
    } while (buckets[target].length >= PER_BUCKET);
    // The creek's shape is the answer's dial; alternate blobs and tendrils
    // so the bank is not all one texture.
    const shade = 0.34 + 0.16 * ((attempts % 4) / 3);
    const cells = growAnswer(n, n, rng, shade, 1 + (attempts % 3));
    const puzzle = puzzleFrom(n, n, cells);
    thin(puzzle, rng, target);
    const grade = gradeOf(puzzle);
    if (grade < 0 || buckets[grade].length >= PER_BUCKET) continue;
    if (!isUnique(puzzle)) {
      console.log(`  !! non-unique board survived thinning at n=${n} — dropped`);
      continue;
    }
    buckets[grade].push(puzzle);
    console.log(`  + n=${n} ${RULE_SETS[grade]} (${buckets[grade].length}/${PER_BUCKET}) at attempt ${attempts} — ${clueCount(puzzle)} numbers`);
  }
  bank[String(n)] = [];
  for (let g = 0; g < RULE_SETS.length; g++) {
    console.log(
      `n=${n} grade=${RULE_SETS[g]}: ${buckets[g].length} boards (${attempts} attempts)` +
        (buckets[g].length ? ` — numbers kept: ${buckets[g].map(clueCount).join(',')} of ${(n + 1) ** 2}` : ''),
    );
    for (const p of buckets[g]) bank[String(n)].push(toJSON(p, RULE_SETS[g]));
  }
  writeFileSync(bankPath as never, JSON.stringify(bank));
}
console.log('wrote src/puzzles.json');
