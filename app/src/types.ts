import type { JSONContent } from '@tiptap/react';

export type BBox = [number, number, number, number]; // [x, y, w, h] normalized 0..1

export interface WordItem {
  id: string;
  text: string;
  line: number;
  bbox: BBox;
  uncertain?: boolean;
  inserted?: boolean;
}

export interface PageData {
  id: string;
  pageNumber: number;
  sourceFile: string;
  image: string;
  width: number;
  height: number;
  title: string;
  words: WordItem[];
  paragraphs: string[][];
}

export interface DocumentDataset {
  version: number;
  documentTitle: string;
  pages: PageData[];
}

export interface SavedPageState {
  title?: string;
  doc?: JSONContent;
  words?: WordItem[];
  updatedAt?: number;
}

export interface SavedAppState {
  pages: Record<string, SavedPageState>;
}

export type OverlayMode = 'all' | 'hover' | 'active';
