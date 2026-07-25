import { clamp, ReadingPosition } from "../model";

export interface PdfPageBox {
  page: number;
  top: number;
  bottom: number;
  height: number;
}

export interface PdfPagePosition {
  page: number;
  totalPages: number;
  pageOffset: number;
}

export type PdfRestoreTarget =
  | { type: "scroll"; top: number }
  | { type: "page"; page: number; pageOffset: number };

export function findCurrentPdfPage(
  pages: PdfPageBox[],
  viewportTop: number,
): PdfPagePosition | null {
  const validPages = pages.filter(isValidPageBox);
  if (validPages.length === 0 || !Number.isFinite(viewportTop)) return null;

  const current = validPages.find((page) => coversViewportTop(page, viewportTop)) ?? validPages.reduce((best, page) => {
    const bestDistance = distanceToViewportTop(best, viewportTop);
    const distance = distanceToViewportTop(page, viewportTop);
    return distance < bestDistance ? page : best;
  });

  return {
    page: current.page,
    totalPages: Math.max(...validPages.map((page) => page.page)),
    pageOffset: clamp((viewportTop - current.top) / Math.max(1, current.height), 0, 1),
  };
}

export function choosePdfRestore(
  position: ReadingPosition,
  _fileMtime: number,
  pages: Set<number>,
): PdfRestoreTarget {
  const page = Math.floor(position.page ?? 0);
  if (page >= 1 && pages.has(page)) {
    return { type: "page", page, pageOffset: clamp(position.pageOffset ?? 0, 0, 1) };
  }

  return { type: "scroll", top: Math.max(0, position.scrollTop) };
}

function isValidPageBox(page: PdfPageBox): boolean {
  return Number.isInteger(page.page) && page.page >= 1 &&
    Number.isFinite(page.top) && Number.isFinite(page.bottom) &&
    Number.isFinite(page.height) && page.height > 0;
}

function distanceToViewportTop(page: PdfPageBox, viewportTop: number): number {
  if (coversViewportTop(page, viewportTop)) return 0;
  return page.bottom <= viewportTop ? viewportTop - page.bottom : page.top - viewportTop;
}

function coversViewportTop(page: PdfPageBox, viewportTop: number): boolean {
  return page.top <= viewportTop && page.bottom > viewportTop;
}
