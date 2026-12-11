import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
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
import { AlertTriangle, Check, CheckCircle2, Loader2, RotateCcw } from 'lucide-react';
import { FontSize, WordLink, wordHighlightPluginKey } from '../extensions/WordLink';
import { WordToolbar } from './WordToolbar';
import type { PageData, WordItem } from '../types';

interface PageSheetEditorProps {
  page: PageData;
  totalPages: number;
  pageTitle: string;
  initialContent: JSONContent;
  words: WordItem[];
  activeWordId: string | null;
  hoveredWordId: string | null;
  selectionSource: 'image' | 'editor' | 'jump' | null;
  searchQuery: string;
  pendingLink: { pageId: string; wordId: string } | null;
  isCurrentPage: boolean;
  onMountEl: (pageId: string, el: HTMLDivElement | null) => void;
  onEditorReady: (pageId: string, editor: Editor | null) => void;
  onFocusPage: (pageId: string, editor: Editor) => void;
  onSelectionStateChange: (pageId: string, hasSelection: boolean) => void;
  onStatsChange: (pageId: string, wordsCount: number, charsCount: number) => void;
  onTitleChange: (pageId: string, title: string) => void;
  onDocChange: (pageId: string, doc: JSONContent) => void;
  onSelectWord: (pageId: string, wordId: string | null) => void;
  onHoverWord: (wordId: string | null) => void;
  onConsumePendingLink: () => void;
  onResetPage: (pageId: string) => void;
}

const PageSheetEditor: React.FC<PageSheetEditorProps> = ({
  page,
  totalPages,
  pageTitle,
  initialContent,
  words,
  activeWordId,
  hoveredWordId,
  selectionSource,
  searchQuery,
  pendingLink,
  isCurrentPage,
  onMountEl,
  onEditorReady,
  onFocusPage,
  onSelectionStateChange,
  onStatsChange,
  onTitleChange,
  onDocChange,
  onSelectWord,
  onHoverWord,
  onConsumePendingLink,
  onResetPage,
}) => {
  const suppressSelectionSync = useRef(false);
  const savedSelectionRange = useRef<{ from: number; to: number } | null>(null);

  const pageWordIds = useMemo(() => new Set(words.map((w) => w.id)), [words]);
  const uncertainIds = useMemo(
    () => new Set(words.filter((w) => w.uncertain).map((w) => w.id)),
    [words]
  );
  const insertedIds = useMemo(
    () => new Set(words.filter((w) => w.inserted).map((w) => w.id)),
    [words]
  );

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
      onEditorReady(page.id, ed);
      const text = ed.getText();
      onStatsChange(page.id, text.trim() ? text.trim().split(/\s+/).length : 0, text.length);
    },
    onDestroy: () => {
      onEditorReady(page.id, null);
    },
    onFocus: ({ editor: ed }) => {
      onFocusPage(page.id, ed);
    },
    onUpdate: ({ editor: ed }) => {
      onDocChange(page.id, ed.getJSON());
      const text = ed.getText();
      onStatsChange(page.id, text.trim() ? text.trim().split(/\s+/).length : 0, text.length);
    },
    onSelectionUpdate: ({ editor: ed }) => {
      onFocusPage(page.id, ed);
      const { from, to, $from } = ed.state.selection;
      const hasSel = to > from;
      onSelectionStateChange(page.id, hasSel);
      if (hasSel) {
        savedSelectionRange.current = { from, to };
      }

      if (suppressSelectionSync.current) {
        suppressSelectionSync.current = false;
        return;
      }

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
        onSelectWord(page.id, wid);
      }
    },
  });

  // Sync ProseMirror decorations cleanly
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const tr = editor.state.tr.setMeta(wordHighlightPluginKey, {
      activeWordId: activeWordId && pageWordIds.has(activeWordId) ? activeWordId : null,
      hoveredWordId: hoveredWordId && pageWordIds.has(hoveredWordId) ? hoveredWordId : null,
      searchQuery,
      uncertainIds,
      insertedIds,
    });
    editor.view.dispatch(tr);
  }, [editor, activeWordId, hoveredWordId, searchQuery, uncertainIds, insertedIds, pageWordIds]);

  // Scroll into view & select word when clicked on IMAGE or jumped via review nav
  useEffect(() => {
    if (!editor || editor.isDestroyed || !activeWordId) return;
    if (!pageWordIds.has(activeWordId)) return;
    if (selectionSource !== 'image' && selectionSource !== 'jump') return;

    onFocusPage(page.id, editor);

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

    requestAnimationFrame(() => {
      const el = editor.view.dom.querySelector(
        `[data-word-id="${CSS.escape(activeWordId)}"]`
      ) as HTMLElement | null;
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    });
  }, [editor, activeWordId, selectionSource, pageWordIds, page.id, onFocusPage]);

  // Apply newly drawn image bounding box to saved text selection on THIS page
  useEffect(() => {
    if (!editor || !pendingLink || pendingLink.pageId !== page.id) return;
    const range = savedSelectionRange.current;
    if (range && range.to > range.from) {
      editor
        .chain()
        .focus()
        .setTextSelection(range)
        .setMark('wordLink', { wordId: pendingLink.wordId })
        .run();
    }
    onConsumePendingLink();
  }, [editor, pendingLink, page.id, onConsumePendingLink]);

  return (
    <div
      ref={(el) => onMountEl(page.id, el)}
      data-editor-page-id={page.id}
      className={`paper-sheet ${isCurrentPage ? 'paper-sheet--current' : ''}`}
    >
      <div className="paper-sheet__header">
        <span className="paper-page-chip">
          Stran {page.pageNumber} / {totalPages}
        </span>
        <input
          type="text"
          className="paper-title-input"
          value={pageTitle}
          onChange={(e) => onTitleChange(page.id, e.target.value)}
          aria-label={`Naslov strani ${page.pageNumber}`}
          placeholder="Naslov strani..."
        />
        <button
          type="button"
          className="reset-link-btn"
          onClick={() => onResetPage(page.id)}
          title="Ponastavi besedilo in okvirčke te strani na izvirno digitalizacijo"
        >
          <RotateCcw size={13} />
          <span>Ponastavi</span>
        </button>
      </div>

      <EditorContent editor={editor} />
    </div>
  );
};

interface EditorPaneProps {
  pages: PageData[];
  totalPages: number;
  currentPageId: string;
  titlesByPage: Record<string, string>;
  initialDocsByPage: Record<string, JSONContent>;
  wordsByPage: Record<string, WordItem[]>;
  liveWordTextsByPage: Record<string, Record<string, string>>;
  resetNoncesByPage: Record<string, number>;
  activeWordId: string | null;
  hoveredWordId: string | null;
  selectionSource: 'image' | 'editor' | 'jump' | null;
  saveStatus: 'saved' | 'saving';
  isDrawingNewBox: boolean;
  pendingLink: { pageId: string; wordId: string } | null;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
  pageElRefs: React.MutableRefObject<Record<string, HTMLDivElement | null>>;
  onScroll?: () => void;
  onTitleChange: (pageId: string, title: string) => void;
  onDocChange: (pageId: string, doc: JSONContent) => void;
  onSelectWord: (pageId: string, wordId: string | null) => void;
  onHoverWord: (wordId: string | null) => void;
  onToggleUncertain: (pageId: string, wordId: string) => void;
  onJumpUncertain: (dir: 1 | -1) => void;
  onStartDrawNewBox: (pageId: string) => void;
  onConsumePendingLink: () => void;
  onResetPage: (pageId: string) => void;
  onExportCurrentDocx: () => void;
  onExportAllDocx: () => void;
  onExportAllTxt: () => void;
}

export const EditorPane: React.FC<EditorPaneProps> = ({
  pages,
  totalPages,
  currentPageId,
  titlesByPage,
  initialDocsByPage,
  wordsByPage,
  liveWordTextsByPage,
  resetNoncesByPage,
  activeWordId,
  hoveredWordId,
  selectionSource,
  saveStatus,
  isDrawingNewBox,
  pendingLink,
  scrollContainerRef,
  pageElRefs,
  onScroll,
  onTitleChange,
  onDocChange,
  onSelectWord,
  onHoverWord,
  onToggleUncertain,
  onJumpUncertain,
  onStartDrawNewBox,
  onConsumePendingLink,
  onResetPage,
  onExportCurrentDocx,
  onExportAllDocx,
  onExportAllTxt,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [focusedPageId, setFocusedPageId] = useState<string>(currentPageId);
  const [focusedEditor, setFocusedEditor] = useState<Editor | null>(null);
  const [hasSelection, setHasSelection] = useState(false);
  const [statsByPage, setStatsByPage] = useState<Record<string, { w: number; c: number }>>({});

  const editorsMapRef = useRef<Record<string, Editor>>({});

  const handleMountEl = useCallback(
    (pageId: string, el: HTMLDivElement | null) => {
      pageElRefs.current[pageId] = el;
    },
    [pageElRefs]
  );

  const handleEditorReady = useCallback(
    (pageId: string, ed: Editor | null) => {
      if (ed) {
        editorsMapRef.current[pageId] = ed;
        setFocusedEditor((prev) => prev ?? ed);
      } else {
        delete editorsMapRef.current[pageId];
      }
    },
    []
  );

  const handleFocusPage = useCallback((pageId: string, ed: Editor) => {
    setFocusedPageId(pageId);
    setFocusedEditor(ed);
  }, []);

  const handleSelectionStateChange = useCallback((pageId: string, hasSel: boolean) => {
    setFocusedPageId(pageId);
    setHasSelection(hasSel);
  }, []);

  const handleStatsChange = useCallback((pageId: string, w: number, c: number) => {
    setStatsByPage((prev) => {
      const cur = prev[pageId];
      if (cur && cur.w === w && cur.c === c) return prev;
      return { ...prev, [pageId]: { w, c } };
    });
  }, []);

  // Ensure toolbar always points to a mounted editor (e.g. when switching single-page mode)
  const toolbarEditor = useMemo(() => {
    if (focusedEditor && !focusedEditor.isDestroyed && editorsMapRef.current[focusedPageId]) {
      return focusedEditor;
    }
    return editorsMapRef.current[currentPageId] ?? editorsMapRef.current[pages[0]?.id] ?? null;
  }, [focusedEditor, focusedPageId, currentPageId, pages]);

  const totalUncertainCount = useMemo(
    () =>
      pages.reduce(
        (acc, p) => acc + (wordsByPage[p.id] ?? p.words).filter((w) => w.uncertain).length,
        0
      ),
    [pages, wordsByPage]
  );

  const activeWordInfo = useMemo(() => {
    if (!activeWordId) return null;
    for (const p of pages) {
      const list = wordsByPage[p.id] ?? p.words;
      const found = list.find((w) => w.id === activeWordId);
      if (found) {
        const liveText = liveWordTextsByPage[p.id]?.[found.id] ?? found.text;
        return { page: p, word: found, liveText };
      }
    }
    return null;
  }, [activeWordId, pages, wordsByPage, liveWordTextsByPage]);

  const { totalWords, totalChars } = useMemo(() => {
    let w = 0;
    let c = 0;
    for (const p of pages) {
      const st = statsByPage[p.id];
      if (st) {
        w += st.w;
        c += st.c;
      }
    }
    return { totalWords: w, totalChars: c };
  }, [pages, statsByPage]);

  return (
    <section className="editor-pane" aria-label="Digitalni urejevalnik besedila">
      <WordToolbar
        editor={toolbarEditor}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        hasTextSelection={hasSelection}
        isDrawingNewBox={isDrawingNewBox}
        uncertainCount={totalUncertainCount}
        onJumpUncertain={onJumpUncertain}
        onStartLinkSelection={() => onStartDrawNewBox(focusedPageId || currentPageId)}
        onExportCurrentDocx={onExportCurrentDocx}
        onExportAllDocx={onExportAllDocx}
        onExportAllTxt={onExportAllTxt}
      />

      {/* Word-style Multi-Page Paper Canvas */}
      <div className="editor-canvas" ref={scrollContainerRef} onScroll={onScroll}>
        <div className="paper-stack">
          {pages.map((page) => (
            <PageSheetEditor
              key={`${page.id}-${resetNoncesByPage[page.id] ?? 0}`}
              page={page}
              totalPages={totalPages}
              pageTitle={titlesByPage[page.id] ?? page.title}
              initialContent={initialDocsByPage[page.id]}
              words={wordsByPage[page.id] ?? page.words}
              activeWordId={activeWordId}
              hoveredWordId={hoveredWordId}
              selectionSource={selectionSource}
              searchQuery={searchQuery}
              pendingLink={pendingLink}
              isCurrentPage={page.id === currentPageId}
              onMountEl={handleMountEl}
              onEditorReady={handleEditorReady}
              onFocusPage={handleFocusPage}
              onSelectionStateChange={handleSelectionStateChange}
              onStatsChange={handleStatsChange}
              onTitleChange={onTitleChange}
              onDocChange={onDocChange}
              onSelectWord={onSelectWord}
              onHoverWord={onHoverWord}
              onConsumePendingLink={onConsumePendingLink}
              onResetPage={onResetPage}
            />
          ))}
        </div>
      </div>

      {/* Word-style Bottom Status Bar */}
      <div className="pane-footer pane-footer--light">
        <div className="pane-footer__left">
          {activeWordInfo ? (
            <>
              <span
                className={`status-dot ${activeWordInfo.word.uncertain ? 'status-dot--red' : 'status-dot--amber'}`}
              />
              <span>
                {activeWordInfo.word.inserted ? 'Vstavljena beseda: ' : 'Povezana beseda: '}
                <strong>{activeWordInfo.liveText}</strong>{' '}
                <span className="muted-inline">
                  · str. {activeWordInfo.page.pageNumber}, vrstica {activeWordInfo.word.line}
                </span>
              </span>
              {activeWordInfo.word.uncertain ? (
                <button
                  type="button"
                  className="verify-btn verify-btn--confirm"
                  onClick={() => onToggleUncertain(activeWordInfo.page.id, activeWordInfo.word.id)}
                  title="Označi besedo kot preverjeno in pravilno"
                >
                  <Check size={12} /> Potrdi besedo
                </button>
              ) : (
                <button
                  type="button"
                  className="verify-btn verify-btn--flag"
                  onClick={() => onToggleUncertain(activeWordInfo.page.id, activeWordInfo.word.id)}
                  title="Označi besedo kot negotovo za kasnejši pregled"
                >
                  <AlertTriangle size={11} /> Negotova
                </button>
              )}
            </>
          ) : (
            <span className="muted-inline">
              Rdeče podčrtane besede so negotove · Pomikaj se po straneh ali klikni besedo
            </span>
          )}
        </div>

        <div className="pane-footer__right">
          <span>{totalWords} besed</span>
          <span className="footer-sep">·</span>
          <span>{totalChars} znakov</span>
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
