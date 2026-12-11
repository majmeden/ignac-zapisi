import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextAlign from '@tiptap/extension-text-align';
import TextStyle from '@tiptap/extension-text-style';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import FontFamily from '@tiptap/extension-font-family';
import Superscript from '@tiptap/extension-superscript';
import Subscript from '@tiptap/extension-subscript';
import Placeholder from '@tiptap/extension-placeholder';
import { CheckCircle2, Loader2, RotateCcw } from 'lucide-react';
import { FontSize, WordLink, wordHighlightPluginKey } from '../extensions/WordLink';
import { WordToolbar } from './WordToolbar';
import type { WordItem } from '../types';

interface EditorPaneProps {
  pageId: string;
  pageTitle: string;
  initialContent: JSONContent;
  words: WordItem[];
  activeWordId: string | null;
  hoveredWordId: string | null;
  selectionSource: 'image' | 'editor' | null;
  saveStatus: 'saved' | 'saving';
  isDrawingNewBox: boolean;
  pendingLinkWordId: string | null;
  onTitleChange: (title: string) => void;
  onDocChange: (doc: JSONContent) => void;
  onSelectWord: (wordId: string | null) => void;
  onHoverWord: (wordId: string | null) => void;
  onStartDrawNewBox: () => void;
  onConsumePendingLink: () => void;
  onResetPage: () => void;
  onExportCurrentDocx: () => void;
  onExportAllDocx: () => void;
  onExportAllTxt: () => void;
}

export const EditorPane: React.FC<EditorPaneProps> = ({
  pageId,
  pageTitle,
  initialContent,
  words,
  activeWordId,
  hoveredWordId,
  selectionSource,
  saveStatus,
  isDrawingNewBox,
  pendingLinkWordId,
  onTitleChange,
  onDocChange,
  onSelectWord,
  onHoverWord,
  onStartDrawNewBox,
  onConsumePendingLink,
  onResetPage,
  onExportCurrentDocx,
  onExportAllDocx,
  onExportAllTxt,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [hasSelection, setHasSelection] = useState(false);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);

  const suppressSelectionSync = useRef(false);
  const savedSelectionRange = useRef<{ from: number; to: number } | null>(null);
  const sheetScrollRef = useRef<HTMLDivElement>(null);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Underline,
      TextStyle,
      FontFamily,
      FontSize,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Superscript,
      Subscript,
      Placeholder.configure({ placeholder: 'Začni urejati digitaliziran zapis...' }),
      WordLink,
    ],
    content: initialContent,
    editorProps: {
      attributes: {
        class: 'word-editor-prose',
        spellcheck: 'false',
      },
      handleDOMEvents: {
        mouseover: (_view, event) => {
          const target = event.target as HTMLElement | null;
          const span = target?.closest?.('[data-word-id]') as HTMLElement | null;
          const wid = span?.getAttribute('data-word-id') ?? null;
          onHoverWord(wid);
          return false;
        },
        mouseleave: () => {
          onHoverWord(null);
          return false;
        },
      },
    },
    onCreate: ({ editor: ed }) => {
      const text = ed.getText();
      setCharCount(text.length);
      setWordCount(text.trim() ? text.trim().split(/\s+/).length : 0);
    },
    onUpdate: ({ editor: ed }) => {
      const json = ed.getJSON();
      onDocChange(json);
      const text = ed.getText();
      setCharCount(text.length);
      setWordCount(text.trim() ? text.trim().split(/\s+/).length : 0);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      const { from, to, $from } = ed.state.selection;
      setHasSelection(to > from);
      if (to > from) {
        savedSelectionRange.current = { from, to };
      }

      if (suppressSelectionSync.current) {
        suppressSelectionSync.current = false;
        return;
      }

      // Detect wordLink mark at cursor (including at the start or end edge of a word)
      const findWordIdAtPos = (): string | null => {
        const direct = $from.marks().find((m) => m.type.name === 'wordLink');
        if (direct?.attrs?.wordId) return direct.attrs.wordId as string;

        const nodeAfter = $from.nodeAfter;
        const afterMark = nodeAfter?.marks?.find((m) => m.type.name === 'wordLink');
        if (afterMark?.attrs?.wordId) return afterMark.attrs.wordId as string;

        const nodeBefore = $from.nodeBefore;
        const beforeMark = nodeBefore?.marks?.find((m) => m.type.name === 'wordLink');
        if (beforeMark?.attrs?.wordId) return beforeMark.attrs.wordId as string;

        return null;
      };

      const wid = findWordIdAtPos();
      if (wid) {
        onSelectWord(wid);
      }
    },
  });

  // Reload editor content cleanly when switching pages
  const loadedPageRef = useRef<string>(pageId);
  useEffect(() => {
    if (!editor) return;
    if (loadedPageRef.current !== pageId) {
      loadedPageRef.current = pageId;
      suppressSelectionSync.current = true;
      editor.commands.setContent(initialContent, false);
      const text = editor.getText();
      setCharCount(text.length);
      setWordCount(text.trim() ? text.trim().split(/\s+/).length : 0);
      sheetScrollRef.current?.scrollTo({ top: 0 });
    }
  }, [editor, pageId, initialContent]);

  // Sync active/hover/search decorations into ProseMirror without touching Undo history
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr.setMeta(wordHighlightPluginKey, {
      activeWordId,
      hoveredWordId,
      searchQuery,
    });
    editor.view.dispatch(tr);
  }, [editor, activeWordId, hoveredWordId, searchQuery]);

  // When a word is clicked on the IMAGE, smoothly scroll editor to it & place caret inside it
  useEffect(() => {
    if (!editor || editor.isDestroyed || !activeWordId || selectionSource !== 'image') return;

    // Find exact ProseMirror range for activeWordId
    let rangeFrom: number | null = null;
    let rangeTo: number | null = null;
    editor.state.doc.descendants((node, pos) => {
      if (!node.isText) return;
      const wl = node.marks.find((m) => m.type.name === 'wordLink');
      if (wl?.attrs?.wordId === activeWordId) {
        if (rangeFrom === null) rangeFrom = pos;
        rangeTo = pos + node.nodeSize;
      }
    });

    if (rangeFrom !== null && rangeTo !== null) {
      suppressSelectionSync.current = true;
      editor.commands.setTextSelection({ from: rangeFrom, to: rangeTo });
    }

    // Smooth scroll the word span into view inside the paper container
    requestAnimationFrame(() => {
      const el = editor.view.dom.querySelector(
        `[data-word-id="${CSS.escape(activeWordId)}"]`
      ) as HTMLElement | null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    });
  }, [editor, activeWordId, selectionSource]);

  // Apply newly drawn image bounding box to the saved text selection in the editor
  useEffect(() => {
    if (!editor || !pendingLinkWordId) return;
    const range = savedSelectionRange.current;
    if (range && range.to > range.from) {
      editor
        .chain()
        .focus()
        .setTextSelection(range)
        .setMark('wordLink', { wordId: pendingLinkWordId })
        .run();
    }
    onConsumePendingLink();
  }, [editor, pendingLinkWordId, onConsumePendingLink]);

  const activeWordMeta = useMemo(
    () => words.find((w) => w.id === activeWordId) ?? null,
    [words, activeWordId]
  );

  return (
    <section className="editor-pane" aria-label="Digitalni urejevalnik besedila">
      <WordToolbar
        editor={editor}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        hasTextSelection={hasSelection}
        isDrawingNewBox={isDrawingNewBox}
        onStartLinkSelection={() => {
          if (editor) {
            const { from, to } = editor.state.selection;
            if (to > from) {
              savedSelectionRange.current = { from, to };
            }
          }
          onStartDrawNewBox();
        }}
        onExportCurrentDocx={onExportCurrentDocx}
        onExportAllDocx={onExportAllDocx}
        onExportAllTxt={onExportAllTxt}
      />

      {/* Word-style Document Paper Canvas */}
      <div className="editor-canvas" ref={sheetScrollRef}>
        <div className="paper-sheet">
          <div className="paper-sheet__header">
            <input
              type="text"
              className="paper-title-input"
              value={pageTitle}
              onChange={(e) => onTitleChange(e.target.value)}
              aria-label="Naslov strani"
              placeholder="Naslov strani..."
            />
            <button
              type="button"
              className="reset-link-btn"
              onClick={onResetPage}
              title="Ponastavi besedilo in okvirčke te strani na izvirno digitalizacijo"
            >
              <RotateCcw size={13} />
              <span>Ponastavi stran</span>
            </button>
          </div>

          <EditorContent editor={editor} />
        </div>
      </div>

      {/* Word-style Bottom Status Bar */}
      <div className="pane-footer pane-footer--light">
        <div className="pane-footer__left">
          {activeWordMeta ? (
            <>
              <span className="status-dot status-dot--amber" />
              <span>
                Povezana beseda: <strong>{activeWordMeta.text}</strong>{' '}
                <span className="muted-inline">· vrstica {activeWordMeta.line}</span>
              </span>
            </>
          ) : (
            <span className="muted-inline">Klikni besedo ali premikaj kazalec s puščicami</span>
          )}
        </div>

        <div className="pane-footer__right">
          <span>{wordCount} besed</span>
          <span className="footer-sep">·</span>
          <span>{charCount} znakov</span>
          <span className="footer-sep">·</span>
          <span className="save-pill">
            {saveStatus === 'saving' ? (
              <>
                <Loader2 size={12} className="spin" /> Shranjujem...
              </>
            ) : (
              <>
                <CheckCircle2 size={12} /> Shranjeno
              </>
            )}
          </span>
        </div>
      </div>
    </section>
  );
};
