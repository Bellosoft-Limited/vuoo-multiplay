// Names of the board lines, so players can point at a place by voice: letters for the rows (A, B, C...) and numbers
// for the columns (1, 2, 3...). The cell in the first row and first column is "A-1".

/** The letter of a row (0 is A). Boards are at most 5 lines wide, far from the end of the alphabet. */
export const rowLetter = (row: number): string => String.fromCharCode(65 + row);

/** The number of a column (0 is 1). */
export const columnNumber = (col: number): string => String(col + 1);

/** The name of a cell, such as "A-1". */
export const cellName = (row: number, col: number): string =>
  `${rowLetter(row)}-${columnNumber(col)}`;
