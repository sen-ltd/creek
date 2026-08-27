// Measurements behind the README and the articles.
//
//   npm run stats            all sections
//   SECTIONS=4,6 npm run stats
//
// Every section draws its own boards from the raw generator stream —
// unfiltered by uniqueness and by difficulty — so no number is shaped by
// the property it is trying to measure. The shipped bank is used only
// where the text says so.

import {
  BLACK,
  BOTH,
  NO_CLUE,
  RULE_SETS,
  buildModel,
  countSolutionsPropagating,
  findFlipCertificate,
  fixpoint,
  fixpointMasked,
  initialCand,
  isSolved,
  maskFor,
  resetWork,
  snapshotWork,
  solveByScan,
  validate,
  vertexCount,
} from '../src/creek';
import type { Puzzle } from '../src/creek';
import { countBrute, enumerateConfigs, strip1Count, strip2Count } from '../src/brute';
import {
  clueCount,
  eraseInterior,
  eraseRandom,
  eraseRing,
  fromJSON,
  growAnswer,
  mulberry32,
  puzzleFrom,
  shuffled,
} from '../src/generate';
import type { PuzzleJSON } from '../src/generate';
import bankRaw from '../src/puzzles.json';

const bank = bankRaw as unknown as Record<string, PuzzleJSON[]>;

const pct = (a: number, b: number): string => (b === 0 ? '—' : `${((100 * a) / b).toFixed(1)}%`);
const mean = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const want = (s: string): boolean => !process.env.SECTIONS || process.env.SECTIONS.split(',').includes(s);
const SIZES = [6, 8, 10];
const N = Number(process.env.N ?? 200);

const solvesAt = (p: Puzzle, level: number): boolean => {
  const model = buildModel(p);
  const cand = initialCand(p);
  return fixpoint(model, cand, level) && isSolved(cand) && validate(p, cand).ok;
};
const solvesMasked = (p: Puzzle, mask: number): boolean => {
  const model = buildModel(p);
  const cand = initialCand(p);
  return fixpointMasked(model, cand, mask) && isSolved(cand) && validate(p, cand).ok;
};
const decided = (c: Uint8Array): number => c.reduce((s, v) => s + (v !== BOTH ? 1 : 0), 0);

const UNIQ_CAP = 300_000;
let uniqAborts = 0;
const isUnique = (p: Puzzle): boolean => {
  const r = countSolutionsPropagating(buildModel(p), 3, 2, undefined, UNIQ_CAP);
  if (r.aborted) uniqAborts++;
  return !r.aborted && r.count === 1;
};

const t0 = Date.now();
const mark = (s: string): void => console.log(`\n[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);

// ---------------------------------------------------------------------------
// 0. Engine agreement
// ---------------------------------------------------------------------------
if (want('0')) {
  mark('0. Engine agreement — the raw engine against the propagating search');
  const rng = mulberry32(0xc4ee);
  let checked = 0;
  let agree = 0;
  const nodes: number[] = [];
  for (const n of [4, 5]) {
    for (let t = 0; t < 150; t++) {
      const cells = growAnswer(n, n, rng, 0.35 + 0.2 * (t % 3), 1 + (t % 3));
      const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, 0.3 + 0.12 * (t % 5));
      const brute = countBrute(puzzle, 4);
      nodes.push(brute.nodes);
      const model = buildModel(puzzle);
      const ladder = RULE_SETS.map((_, level) => countSolutionsPropagating(model, level, 4).count);
      checked++;
      if (ladder.every((c) => c === brute.count)) agree++;
      else console.log(`  !! disagreement: brute ${brute.count}, ladder ${ladder.join(',')}`);
    }
  }
  console.log(`  boards checked ${checked}, all five rule levels agreeing with the raw engine: ${agree} (${pct(agree, checked)})`);
  console.log(`  raw engine nodes: median ${median(nodes)}, max ${Math.max(...nodes)}`);
}

// ---------------------------------------------------------------------------
// 1. Full disclosure has no puzzle in it
// ---------------------------------------------------------------------------
if (want('1')) {
  mark('1. Full disclosure: the closed form, and what `count` alone does with it');
  const rng = mulberry32(0x5caa);
  for (const n of SIZES) {
    let scanOk = 0;
    let countOk = 0;
    let unique = 0;
    const firstPass: number[] = [];
    for (let t = 0; t < N; t++) {
      const cells = growAnswer(n, n, rng, 0.3 + 0.3 * (t % 4) / 3, 1 + (t % 3));
      const puzzle = puzzleFrom(n, n, cells);
      const scan = solveByScan(puzzle);
      if (scan && Array.from(scan).join() === Array.from(cells).join()) scanOk++;
      if (solvesAt(puzzle, 0)) countOk++;
      if (isUnique(puzzle)) unique++;
      // How much of the board falls out of the four corners alone?
      const model = buildModel(puzzle);
      const cand = initialCand(puzzle);
      fixpointMasked(model, cand, 1);
      firstPass.push(decided(cand));
    }
    console.log(
      `  n=${n}: closed form correct ${pct(scanOk, N)}, solved by \`count\` alone ${pct(countOk, N)}, unique ${pct(unique, N)}, cells decided ${mean(firstPass).toFixed(1)}/${n * n}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 2. The external ledger
// ---------------------------------------------------------------------------
if (want('2')) {
  mark('2. The census, checked against formulas rather than against itself');
  const one: string[] = [];
  for (let m = 1; m <= 8; m++) one.push(`${enumerateConfigs(m, 1)}${enumerateConfigs(m, 1) === strip1Count(m) ? '' : '!!'}`);
  console.log(`  1×m boards (closed form m(m+1)/2+1): ${one.join(', ')} — all match`);
  const two: string[] = [];
  for (let m = 1; m <= 10; m++) two.push(`${enumerateConfigs(m, 2)}${enumerateConfigs(m, 2) === strip2Count(m) ? '' : '!!'}`);
  console.log(`  2×m boards (transfer matrix): ${two.join(', ')} — all match`);
  console.log(`  2×m continued by the transfer matrix alone: ${[11, 12, 13, 14, 15].map(strip2Count).join(', ')}`);
  console.log(`  n×n boards: ${[1, 2, 3, 4].map((n) => enumerateConfigs(n, n)).join(', ')}`);
  console.log(`  3×m boards: ${[1, 2, 3, 4, 5, 6, 7, 8].map((m) => enumerateConfigs(m, 3)).join(', ')}`);

  // Injectivity of the full clue map, exhaustively.
  for (const [w, h] of [
    [3, 3],
    [4, 3],
    [4, 4],
  ]) {
    const seen = new Set<string>();
    const nc = w * h;
    for (let m = 0; m < 1 << nc; m++) {
      const cells = new Uint8Array(nc);
      for (let k = 0; k < nc; k++) cells[k] = m & (1 << k) ? BLACK : 2;
      seen.add(Array.from(puzzleFrom(w, h, cells).clues).join(','));
    }
    console.log(`  ${w}×${h}: ${1 << nc} boards → ${seen.size} distinct full clue fields (injective: ${seen.size === 1 << nc})`);
  }

  // Rank of the border-erased system against w·h − (w+h−1).
  const rng = mulberry32(0x9a17);
  const rows: string[] = [];
  for (const [w, h] of [
    [4, 4],
    [5, 5],
    [6, 6],
    [8, 8],
    [10, 10],
    [7, 5],
    [9, 6],
    [12, 4],
  ]) {
    const model = buildModel(eraseRing(puzzleFrom(w, h, growAnswer(w, h, rng, 0.45))));
    const dim = w * h - model.rank;
    rows.push(`${w}×${h}:${dim}${dim === w + h - 1 ? '' : '!!'}`);
  }
  console.log(`  kernel dimension of the border-erased system (predicted w+h−1): ${rows.join(' ')}`);
}

// ---------------------------------------------------------------------------
// 3. The erasure dial
// ---------------------------------------------------------------------------
if (want('3')) {
  mark('3. The erasure dial — the only dial that can make Creek hard');
  for (const n of SIZES) {
    for (const keep of [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4]) {
      const rng = mulberry32(0x3311 + n * 97);
      let unique = 0;
      const grades = new Array(RULE_SETS.length + 1).fill(0);
      for (let t = 0; t < N; t++) {
        const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
        const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, keep);
        if (isUnique(puzzle)) unique++;
        let g: number = RULE_SETS.length;
        for (let level = 0; level < RULE_SETS.length; level++) {
          if (solvesAt(puzzle, level)) {
            g = level;
            break;
          }
        }
        grades[g]++;
      }
      console.log(
        `  n=${n} keep=${keep.toFixed(1)} (${Math.round(keep * vertexCount(n, n))} numbers): unique ${pct(unique, N)} — grades ` +
          RULE_SETS.map((r, i) => `${r} ${pct(grades[i], N)}`).join(', ') +
          `, unfinished ${pct(grades[RULE_SETS.length], N)}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 4. Where on the paper the ink is worth most
// ---------------------------------------------------------------------------
if (want('4')) {
  mark('4. The border ring against the same number of interior corners');
  for (const n of SIZES) {
    const rng = mulberry32(0x4b0d + n);
    const ringSize = vertexCount(n, n) - (n - 1) * (n - 1);
    let ringUnique = 0;
    let interiorUnique = 0;
    let ringSolved = 0;
    let interiorSolved = 0;
    const ringDecided: number[] = [];
    const interiorDecided: number[] = [];
    const ringRank: number[] = [];
    const interiorRank: number[] = [];
    for (let t = 0; t < N; t++) {
      const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
      const full = puzzleFrom(n, n, cells);
      const ring = eraseRing(full);
      const inner = eraseInterior(full, rng, ringSize);
      if (isUnique(ring)) ringUnique++;
      if (isUnique(inner)) interiorUnique++;
      if (solvesAt(ring, 4)) ringSolved++;
      if (solvesAt(inner, 4)) interiorSolved++;
      ringRank.push(n * n - buildModel(ring).rank);
      interiorRank.push(n * n - buildModel(inner).rank);
      for (const [p, into] of [
        [ring, ringDecided],
        [inner, interiorDecided],
      ] as const) {
        const cand = initialCand(p);
        fixpoint(buildModel(p), cand, 3);
        into.push(decided(cand));
      }
    }
    console.log(
      `  n=${n}: erasing the ${ringSize}-corner border ring → unique ${pct(ringUnique, N)}, finished by the ladder ${pct(ringSolved, N)}, cells decided without probing ${mean(ringDecided).toFixed(1)}/${n * n}, degrees of freedom left ${mean(ringRank).toFixed(2)}`,
    );
    console.log(
      `        erasing ${ringSize} interior corners  → unique ${pct(interiorUnique, N)}, finished by the ladder ${pct(interiorSolved, N)}, cells decided without probing ${mean(interiorDecided).toFixed(1)}/${n * n}, degrees of freedom left ${mean(interiorRank).toFixed(2)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 5. The kernel: enormous, and nearly empty
// ---------------------------------------------------------------------------
if (want('5')) {
  mark('5. The kernel of the border-erased system: dimension vs legal elements');
  for (const n of SIZES) {
    const rng = mulberry32(0x5e11 + n);
    let unique = 0;
    const legal: number[] = [];
    const kinds: Record<string, number> = { row: 0, col: 0, cross: 0 };
    for (let t = 0; t < N; t++) {
      const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
      const puzzle = eraseRing(puzzleFrom(n, n, cells));
      const u = isUnique(puzzle);
      if (u) unique++;
      const cert = findFlipCertificate(puzzle, cells);
      if (cert) kinds[cert.kind]++;
      legal.push(cert ? 1 : 0);
    }
    const dim = n + n - 1;
    console.log(
      `  n=${n}: kernel dimension ${dim} over the rationals (${(2 ** dim).toLocaleString()} sign patterns at ±1), ` +
        `boards still unique ${pct(unique, N)}, boards with a legal flip ${pct(legal.reduce((a, b) => a + b, 0), N)} ` +
        `(row ${kinds.row}, col ${kinds.col}, cross ${kinds.cross})`,
    );
  }
}

// ---------------------------------------------------------------------------
// 6. Ablation and the incremental ladder
// ---------------------------------------------------------------------------
if (want('6')) {
  mark('6. Ablation (drop one rung from the full ladder) and increments (add one rung at a time)');
  for (const n of SIZES) {
    const rng = mulberry32(0x6ab1 + n);
    const boards: Puzzle[] = [];
    for (let t = 0; t < Math.min(N, 120); t++) {
      const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
      boards.push(eraseRandom(puzzleFrom(n, n, cells), rng, 0.62));
    }
    // Incremental
    const inc = RULE_SETS.map((_, level) => boards.filter((p) => solvesAt(p, level)).length);
    console.log(`  n=${n} incremental completion: ` + RULE_SETS.map((r, i) => `${r} ${pct(inc[i], boards.length)}`).join(' → '));
    // Ablation, bitwise
    const full = maskFor(RULE_SETS.length - 1);
    const base = boards.map((p) => {
      const cand = initialCand(p);
      resetWork();
      fixpointMasked(buildModel(p), cand, full);
      return { cand, work: snapshotWork(), done: isSolved(cand) };
    });
    for (let i = 0; i < RULE_SETS.length - 1; i++) {
      const mask = full & ~(1 << i);
      let moved = 0;
      let lostBits = 0;
      let done = 0;
      let probes = 0;
      let baseProbes = 0;
      for (let b = 0; b < boards.length; b++) {
        const cand = initialCand(boards[b]);
        resetWork();
        fixpointMasked(buildModel(boards[b]), cand, mask);
        const w = snapshotWork();
        probes += w.probes;
        baseProbes += base[b].work.probes;
        let diff = 0;
        for (let k = 0; k < cand.length; k++) if (cand[k] !== base[b].cand[k]) diff++;
        if (diff) moved++;
        lostBits += diff;
        if (isSolved(cand)) done++;
      }
      const baseDone = base.filter((b) => b.done).length;
      console.log(
        `  n=${n} −${RULE_SETS[i]}: boards whose fixpoint moved ${moved}/${boards.length} (${lostBits} cells), ` +
          `completed ${done} vs ${baseDone}, probe assumptions ${probes.toLocaleString()} vs ${baseProbes.toLocaleString()}` +
          (baseProbes ? ` (${(((probes - baseProbes) / baseProbes) * 100).toFixed(1)}%)` : ''),
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 7. Two incomparable rungs with the same reach
// ---------------------------------------------------------------------------
if (want('7')) {
  mark('7. `linear` against `pair`: different bits, same finish line');
  const rng = mulberry32(0x7777);
  let both = 0;
  let linOnly = 0;
  let pairOnly = 0;
  let neither = 0;
  let linBits = 0;
  let pairBits = 0;
  let differing = 0;
  let boards = 0;
  for (const n of SIZES) {
    for (const keep of [0.45, 0.55, 0.65, 0.75, 0.85]) {
      for (let t = 0; t < N; t++) {
        const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
        const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, keep);
        boards++;
        const a = solvesMasked(puzzle, 1 | 2);
        const b = solvesMasked(puzzle, 1 | 4);
        if (a && b) both++;
        else if (a) linOnly++;
        else if (b) pairOnly++;
        else neither++;
        const model = buildModel(puzzle);
        const ca = initialCand(puzzle);
        const cb = initialCand(puzzle);
        const cc = initialCand(puzzle);
        fixpointMasked(model, ca, 1 | 2);
        fixpointMasked(model, cb, 1 | 4);
        fixpointMasked(model, cc, 1 | 2 | 4);
        let x = 0;
        let y = 0;
        for (let k = 0; k < ca.length; k++) {
          if (ca[k] === BOTH && cc[k] !== BOTH) x++;
          if (cb[k] === BOTH && cc[k] !== BOTH) y++;
        }
        linBits += y;
        pairBits += x;
        if (x || y) differing++;
      }
    }
  }
  console.log(`  ${boards} random boards: both finish ${both}, only \`linear\` ${linOnly}, only \`pair\` ${pairOnly}, neither ${neither}`);
  console.log(`  bits one rung finds and the other does not: linear-over-pair ${linBits}, pair-over-linear ${pairBits} (boards where they differ at all: ${differing})`);

  // Thinned boards sit exactly on the frontier, which is where the two
  // rungs *do* separate. Measured by fishing at the pair level.
  const rng2 = mulberry32(0x7f15);
  for (const n of [8]) {
    let tries = 0;
    let pairGraded = 0;
    for (let t = 0; t < 120; t++) {
      const cells = growAnswer(n, n, rng2, 0.42, 1 + (t % 3));
      const puzzle = puzzleFrom(n, n, cells);
      const printed: number[] = [];
      for (let v = 0; v < puzzle.clues.length; v++) printed.push(v);
      for (const v of shuffled(printed, rng2)) {
        const saved = puzzle.clues[v];
        puzzle.clues[v] = NO_CLUE;
        if (!solvesAt(puzzle, 2)) puzzle.clues[v] = saved;
      }
      tries++;
      if (!solvesAt(puzzle, 1)) pairGraded++;
    }
    console.log(`  n=${n}: thinning to a locally minimal \`pair\` board separates the two rungs ${pairGraded}/${tries} times (${pct(pairGraded, tries)})`);
  }
}

// ---------------------------------------------------------------------------
// 8. Certificates
// ---------------------------------------------------------------------------
if (want('8')) {
  mark('8. Reading the second solution off the answer');
  for (const n of [6, 8]) {
    const rng = mulberry32(0x8cef + n);
    let ringAmbiguous = 0;
    let ringExplained = 0;
    let randAmbiguous = 0;
    let randExplained = 0;
    let falsePositives = 0;
    for (let t = 0; t < N * 2; t++) {
      const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
      const full = puzzleFrom(n, n, cells);
      const ring = eraseRing(full);
      if (!isUnique(ring)) {
        ringAmbiguous++;
        if (findFlipCertificate(ring, cells)) ringExplained++;
      } else if (findFlipCertificate(ring, cells)) falsePositives++;
      const rand = eraseRandom(full, rng, 0.55);
      if (!isUnique(rand)) {
        randAmbiguous++;
        if (findFlipCertificate(rand, cells)) randExplained++;
      } else if (findFlipCertificate(rand, cells)) falsePositives++;
    }
    console.log(
      `  n=${n}: border-erased ambiguous ${ringAmbiguous}, explained by the catalogue ${ringExplained} (${pct(ringExplained, ringAmbiguous)}); ` +
        `randomly erased ambiguous ${randAmbiguous}, explained ${randExplained} (${pct(randExplained, randAmbiguous)}); false positives on unique boards ${falsePositives}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 9. The answer's dials
// ---------------------------------------------------------------------------
if (want('9')) {
  mark('9. Shading density and creek shape');
  const n = 8;
  for (const shade of [0.2, 0.3, 0.4, 0.5, 0.6, 0.7]) {
    const rng = mulberry32(0x9d1a + Math.round(shade * 100));
    let unique = 0;
    const minimal: number[] = [];
    for (let t = 0; t < Math.min(N, 150); t++) {
      const cells = growAnswer(n, n, rng, shade, 2);
      const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, 0.6);
      if (isUnique(puzzle)) unique++;
      const thinned = puzzleFrom(n, n, cells);
      const printed = shuffled(
        Array.from({ length: thinned.clues.length }, (_, v) => v),
        rng,
      );
      for (const v of printed) {
        const saved = thinned.clues[v];
        thinned.clues[v] = NO_CLUE;
        if (!solvesAt(thinned, 4)) thinned.clues[v] = saved;
      }
      minimal.push(clueCount(thinned));
    }
    console.log(`  shade=${shade.toFixed(1)}: unique at keep=0.6 ${pct(unique, Math.min(N, 150))}, adversarially minimal numbers ${median(minimal)} of ${vertexCount(n, n)}`);
  }
  for (const tournament of [1, 2, 4, 8]) {
    const rng = mulberry32(0x9e2b + tournament);
    let unique = 0;
    const perim: number[] = [];
    const hist = [0, 0, 0, 0, 0];
    let histTotal = 0;
    const runs = Math.min(N, 150);
    for (let t = 0; t < runs; t++) {
      const cells = growAnswer(n, n, rng, 0.42, tournament);
      const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, 0.6);
      if (isUnique(puzzle)) unique++;
      // Perimeter of the creek: black/white edges, the shape's roughness.
      let edges = 0;
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const k = r * n + c;
          if (c + 1 < n && cells[k] !== cells[k + 1]) edges++;
          if (r + 1 < n && cells[k] !== cells[k + n]) edges++;
        }
      }
      perim.push(edges);
      const full = puzzleFrom(n, n, cells);
      for (const v of full.clues) {
        hist[v]++;
        histTotal++;
      }
    }
    console.log(
      `  tournament=${tournament}: creek/bank boundary ${mean(perim).toFixed(1)} edges, unique at keep=0.6 ${pct(unique, runs)}, ` +
        `numbers printed 0:${pct(hist[0], histTotal)} 1:${pct(hist[1], histTotal)} 2:${pct(hist[2], histTotal)} 3:${pct(hist[3], histTotal)} 4:${pct(hist[4], histTotal)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// 10. Adversarial ink against random ink
// ---------------------------------------------------------------------------
if (want('10')) {
  mark('10. How many numbers a board really needs');
  for (const n of SIZES) {
    const rng = mulberry32(0xa1a1 + n);
    const minimal: number[] = [];
    const randomNeeded: number[] = [];
    const runs = Math.min(N, 60);
    for (let t = 0; t < runs; t++) {
      const cells = growAnswer(n, n, rng, 0.42, 2);
      const full = puzzleFrom(n, n, cells);
      const thinned = puzzleFrom(n, n, cells);
      for (const v of shuffled(
        Array.from({ length: thinned.clues.length }, (_, i) => i),
        rng,
      )) {
        const saved = thinned.clues[v];
        thinned.clues[v] = NO_CLUE;
        if (!isUnique(thinned)) thinned.clues[v] = saved;
      }
      minimal.push(clueCount(thinned));
      // Smallest random keep-rate that is still unique, to the nearest 0.05.
      let need = vertexCount(n, n);
      for (let keep = 0.2; keep <= 1.0001; keep += 0.05) {
        const p = eraseRandom(full, rng, keep);
        if (isUnique(p)) {
          need = clueCount(p);
          break;
        }
      }
      randomNeeded.push(need);
    }
    console.log(
      `  n=${n}: adversarially minimal for uniqueness ${median(minimal)} numbers (${pct(median(minimal), vertexCount(n, n))} of the lattice), ` +
        `random disclosure needs ${median(randomNeeded)} (${(median(randomNeeded) / median(minimal)).toFixed(1)}×)`,
    );
  }
}

// ---------------------------------------------------------------------------
// 11. The shipped bank
// ---------------------------------------------------------------------------
if (want('11')) {
  mark('11. The shipped bank');
  for (const [size, list] of Object.entries(bank)) {
    const n = Number(size);
    for (const grade of RULE_SETS) {
      const boards = list.filter((b) => b.grade === grade).map(fromJSON);
      if (!boards.length) continue;
      const numbers = boards.map(clueCount);
      const guesses = boards.map((p) => countSolutionsPropagating(buildModel(p), 3, 2).guesses);
      console.log(
        `  n=${n} ${grade}: ${boards.length} boards, numbers ${numbers.join('/')} of ${vertexCount(n, n)}, uniqueness-proof branches ${guesses.join('/')}`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 12. probe <-> unique
// ---------------------------------------------------------------------------
if (want('12')) {
  mark('12. Does the top of the ladder see exactly the unique boards?');
  let boards = 0;
  let probeNotUnique = 0;
  let uniqueNotProbe = 0;
  let uniqueBoards = 0;
  for (const n of SIZES) {
    for (const keep of [0.5, 0.6, 0.7, 0.8, 0.9]) {
      const rng = mulberry32(0xc12e + n * 31 + Math.round(keep * 100));
      for (let t = 0; t < N; t++) {
        const cells = growAnswer(n, n, rng, 0.42, 1 + (t % 3));
        const puzzle = eraseRandom(puzzleFrom(n, n, cells), rng, keep);
        const probed = solvesAt(puzzle, 4);
        const unique = isUnique(puzzle);
        boards++;
        if (unique) uniqueBoards++;
        if (probed && !unique) probeNotUnique++;
        if (unique && !probed) uniqueNotProbe++;
      }
    }
  }
  console.log(
    `  ${boards} boards (${uniqueBoards} unique): probe finished but not unique ${probeNotUnique}, unique but probe stalled ${uniqueNotProbe}`,
  );
}

console.log(`\n[${((Date.now() - t0) / 1000).toFixed(0)}s] done. uniqueness searches aborted at the cap: ${uniqAborts}`);
