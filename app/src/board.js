// Cave layout rules: neighbours, adjacent-bat counts, flood fill and seeded cave
// generation. Cells are indexed row-major,
// index = row * width + column, with row 0 at the top.

import { createPcg32 } from "./random.js";

export const BOARD_STREAM = 1;
export const MAX_CAVE_ATTEMPTS = 1000;

function assertDimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError("width and height must be positive integers");
  }
}

function assertCellIndex(index, width, height) {
  if (!Number.isInteger(index) || index < 0 || index >= width * height) {
    throw new RangeError(`cell ${index} is outside a ${width}×${height} cave`);
  }
}

/** Indices of the up to 8 neighbours of a cell, in ascending order. */
export function neighbourIndices(index, width, height) {
  assertDimensions(width, height);
  assertCellIndex(index, width, height);
  const row = Math.floor(index / width);
  const column = index % width;
  const neighbours = [];
  for (let rowOffset = -1; rowOffset <= 1; rowOffset += 1) {
    for (let columnOffset = -1; columnOffset <= 1; columnOffset += 1) {
      const neighbourRow = row + rowOffset;
      const neighbourColumn = column + columnOffset;
      const isSelf = rowOffset === 0 && columnOffset === 0;
      if (
        !isSelf &&
        neighbourRow >= 0 &&
        neighbourRow < height &&
        neighbourColumn >= 0 &&
        neighbourColumn < width
      ) {
        neighbours.push(neighbourRow * width + neighbourColumn);
      }
    }
  }
  return neighbours;
}

/** Number of bats among each cell's neighbours, for every cell. */
export function adjacentBatCounts(batCells, width, height) {
  assertDimensions(width, height);
  const batSet = new Set(batCells);
  return Array.from({ length: width * height }, (_, index) =>
    neighbourIndices(index, width, height).filter((neighbour) => batSet.has(neighbour))
      .length,
  );
}

/**
 * Cells opened by lighting `startIndex`: the cell itself and, through every zero
 * cell reached, its neighbours. Returns only newly opened cells, ascending. The
 * caller guarantees the start cell holds no bat; neighbours of a zero cell never do.
 */
export function floodOpen(startIndex, { width, height, adjacentCounts, opened }) {
  assertCellIndex(startIndex, width, height);
  if (opened[startIndex]) {
    return [];
  }
  const newlyOpened = new Set([startIndex]);
  const pending = [startIndex];
  while (pending.length > 0) {
    const index = pending.pop();
    if (adjacentCounts[index] !== 0) {
      continue;
    }
    for (const neighbour of neighbourIndices(index, width, height)) {
      if (!opened[neighbour] && !newlyOpened.has(neighbour)) {
        newlyOpened.add(neighbour);
        pending.push(neighbour);
      }
    }
  }
  return [...newlyOpened].sort((first, second) => first - second);
}

/**
 * Place bats with the reference shuffle on board stream Pcg32(seed, 1), retrying
 * until a zero cell exists, then choose the start cell among the zero cells.
 * Returns { batCells (ascending), startCell, attempts }.
 */
export function generateCave(seed, { width, height, bats }) {
  assertDimensions(width, height);
  const cellCount = width * height;
  if (!Number.isInteger(bats) || bats < 1 || bats >= cellCount) {
    throw new RangeError("bats must be at least 1 and fewer than the cells");
  }

  const boardStream = createPcg32(seed, BOARD_STREAM);
  for (let attempt = 1; attempt <= MAX_CAVE_ATTEMPTS; attempt += 1) {
    // Reference shuffle loop: for i = n; i > 1; i--, swap order[bounded(i)].
    const order = Array.from({ length: cellCount }, (_, index) => index);
    for (let remaining = cellCount; remaining > 1; remaining -= 1) {
      const chosen = boardStream.bounded(remaining);
      [order[chosen], order[remaining - 1]] = [order[remaining - 1], order[chosen]];
    }

    const batCells = order.slice(0, bats).sort((first, second) => first - second);
    const batSet = new Set(batCells);
    const counts = adjacentBatCounts(batCells, width, height);
    const zeroCells = [];
    for (let index = 0; index < cellCount; index += 1) {
      if (!batSet.has(index) && counts[index] === 0) {
        zeroCells.push(index);
      }
    }
    if (zeroCells.length > 0) {
      const startCell = zeroCells[boardStream.bounded(zeroCells.length)];
      return { batCells, startCell, attempts: attempt };
    }
  }
  throw new RangeError(`no cave with a zero cell after ${MAX_CAVE_ATTEMPTS} attempts`);
}

/** Display name of a cell: column letter plus 1-based row number (A1 is top left). */
export function cellName(index, width) {
  const row = Math.floor(index / width);
  const column = index % width;
  return `${String.fromCharCode(65 + column)}${row + 1}`;
}
