import type { JSONContent } from '@tiptap/react';
import {
  AlignmentType,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
  UnderlineType,
} from 'docx';
import type { PageData, SavedPageState } from '../types';

/**
 * Build initial TipTap JSON document from a PageData object.
 * Each word receives a `wordLink` mark with its unique `wordId`, separated by plain spaces.
 */
export function buildInitialDoc(page: PageData): JSONContent {
  const wordMap = new Map(page.words.map((w) => [w.id, w]));
  const content: JSONContent[] = [];

  for (const paraIds of page.paragraphs) {
    const inlineNodes: JSONContent[] = [];
    paraIds.forEach((wid, idx) => {
      const w = wordMap.get(wid);
      if (!w) return;
      if (idx > 0) {
        inlineNodes.push({ type: 'text', text: ' ' });
      }
      inlineNodes.push({
        type: 'text',
        text: w.text,
        marks: [{ type: 'wordLink', attrs: { wordId: w.id } }],
      });
    });

    if (inlineNodes.length > 0) {
      content.push({
        type: 'paragraph',
        content: inlineNodes,
      });
    }
  }

  if (content.length === 0) {
    content.push({ type: 'paragraph' });
  }

  return {
    type: 'doc',
    content,
  };
}

/**
 * Extract live edited text per wordId from a TipTap JSON document,
 * so the left-pane tooltip & status bar always show the user's latest edits.
 */
export function extractWordTextMap(doc: JSONContent | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  if (!doc) return map;

  const walk = (node: JSONContent) => {
    if (node.type === 'text' && node.text) {
      const wl = node.marks?.find((m) => m.type === 'wordLink');
      const wid = wl?.attrs?.wordId as string | undefined;
      if (wid) {
        map[wid] = (map[wid] ?? '') + node.text;
      }
    }
    if (node.content) {
      for (const child of node.content) {
        walk(child);
      }
    }
  };

  walk(doc);
  return map;
}

/**
 * Extract clean plain text from a TipTap JSON document.
 */
export function extractPlainText(doc: JSONContent | undefined): string {
  if (!doc || !doc.content) return '';
  const blocks: string[] = [];

  const getText = (node: JSONContent): string => {
    if (node.type === 'text') return node.text ?? '';
    if (node.type === 'hardBreak') return '\n';
    if (!node.content) return '';
    return node.content.map(getText).join('');
  };

  for (const node of doc.content) {
    if (node.type === 'bulletList' || node.type === 'orderedList') {
      const items = (node.content ?? []).map((li, i) => {
        const prefix = node.type === 'orderedList' ? `${i + 1}. ` : '• ';
        return prefix + getText(li);
      });
      blocks.push(items.join('\n'));
    } else {
      blocks.push(getText(node));
    }
  }

  return blocks.join('\n\n');
}

function mapAlignment(align?: string) {
  switch (align) {
    case 'center':
      return AlignmentType.CENTER;
    case 'right':
      return AlignmentType.RIGHT;
    case 'justify':
      return AlignmentType.JUSTIFIED;
    default:
      return AlignmentType.LEFT;
  }
}

function tiptapNodeToDocxParagraphs(node: JSONContent): Paragraph[] {
  const paragraphs: Paragraph[] = [];

  const buildRuns = (children?: JSONContent[]): TextRun[] => {
    const runs: TextRun[] = [];
    for (const child of children ?? []) {
      if (child.type === 'hardBreak') {
        runs.push(new TextRun({ break: 1 }));
        continue;
      }
      if (child.type !== 'text' || !child.text) continue;
      const marks = child.marks ?? [];
      const bold = marks.some((m) => m.type === 'bold');
      const italics = marks.some((m) => m.type === 'italic');
      const underline = marks.some((m) => m.type === 'underline');
      const strike = marks.some((m) => m.type === 'strike');
      const superScript = marks.some((m) => m.type === 'superscript');
      const subScript = marks.some((m) => m.type === 'subscript');
      const textStyle = marks.find((m) => m.type === 'textStyle');
      const colorRaw = textStyle?.attrs?.color as string | undefined;
      const fontSizeRaw = textStyle?.attrs?.fontSize as string | undefined;
      const fontFamily = textStyle?.attrs?.fontFamily as string | undefined;

      let sizeHalfPts = 24; // 12pt default
      if (fontSizeRaw) {
        const px = parseFloat(fontSizeRaw);
        if (!Number.isNaN(px) && px > 0) {
          sizeHalfPts = Math.round(px * 0.75 * 2);
        }
      }

      const colorHex = colorRaw?.startsWith('#') ? colorRaw.slice(1) : undefined;

      runs.push(
        new TextRun({
          text: child.text,
          bold,
          italics,
          underline: underline ? { type: UnderlineType.SINGLE } : undefined,
          strike,
          superScript,
          subScript,
          color: colorHex,
          size: sizeHalfPts,
          font: fontFamily || 'Georgia',
        })
      );
    }
    return runs;
  };

  if (node.type === 'paragraph') {
    paragraphs.push(
      new Paragraph({
        alignment: mapAlignment(node.attrs?.textAlign as string | undefined),
        spacing: { after: 180, line: 340 },
        children: buildRuns(node.content),
      })
    );
  } else if (node.type === 'heading') {
    const level = (node.attrs?.level as number | undefined) ?? 1;
    const headingMap: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
      1: HeadingLevel.HEADING_1,
      2: HeadingLevel.HEADING_2,
      3: HeadingLevel.HEADING_3,
    };
    paragraphs.push(
      new Paragraph({
        heading: headingMap[level] ?? HeadingLevel.HEADING_2,
        alignment: mapAlignment(node.attrs?.textAlign as string | undefined),
        spacing: { before: 240, after: 140 },
        children: buildRuns(node.content),
      })
    );
  } else if (node.type === 'blockquote') {
    for (const inner of node.content ?? []) {
      paragraphs.push(
        new Paragraph({
          indent: { left: 720 },
          spacing: { after: 160, line: 320 },
          children: buildRuns(inner.content),
        })
      );
    }
  } else if (node.type === 'bulletList' || node.type === 'orderedList') {
    (node.content ?? []).forEach((li, idx) => {
      const firstPara = li.content?.[0];
      const prefix = node.type === 'orderedList' ? `${idx + 1}. ` : '• ';
      paragraphs.push(
        new Paragraph({
          indent: { left: 540 },
          spacing: { after: 100 },
          children: [new TextRun({ text: prefix, font: 'Georgia', size: 24 }), ...buildRuns(firstPara?.content)],
        })
      );
    });
  }

  return paragraphs;
}

export async function exportToDocx(
  pages: PageData[],
  savedPages: Record<string, SavedPageState>,
  filename: string,
  includeHeaders = true
) {
  const children: Paragraph[] = [];

  pages.forEach((page, idx) => {
    const saved = savedPages[page.id];
    const title = saved?.title ?? page.title;
    const doc = saved?.doc ?? buildInitialDoc(page);

    if (includeHeaders) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: idx === 0 ? 0 : 360, after: 180 },
          children: [
            new TextRun({
              text: `${title} (${page.sourceFile})`,
              bold: true,
              font: 'Georgia',
              size: 28,
            }),
          ],
        })
      );
    }

    for (const block of doc.content ?? []) {
      children.push(...tiptapNodeToDocxParagraphs(block));
    }
  });

  const document = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
          },
        },
        children,
      },
    ],
  });

  const blob = await Packer.toBlob(document);
  triggerDownload(blob, filename);
}

export function exportToTxt(
  pages: PageData[],
  savedPages: Record<string, SavedPageState>,
  filename: string
) {
  const sections = pages.map((page) => {
    const saved = savedPages[page.id];
    const title = saved?.title ?? page.title;
    const doc = saved?.doc ?? buildInitialDoc(page);
    return `=== ${title} (${page.sourceFile}) ===\n\n${extractPlainText(doc)}`;
  });

  const blob = new Blob([sections.join('\n\n\n')], { type: 'text/plain;charset=utf-8' });
  triggerDownload(blob, filename);
}

export function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
