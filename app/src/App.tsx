import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import { BookOpen, ChevronLeft, ChevronRight, Link2 } from 'lucide-react';
import { ImagePane } from './components/ImagePane';
import { EditorPane } from './components/EditorPane';
import {
  buildInitialDoc,
  exportToDocx,
  exportToTxt,
  extractWordTextMap,
} from './utils/docBuilder';
import type { BBox, DocumentDataset, SavedAppState, SavedPageState, WordItem } from './types';

const LS_KEY = 'ignac-zapisi-state-v1';

export default function App() {
  const [dataset, setDataset] = useState<DocumentDataset | null>(null);
  const [savedPages, setSavedPages] = useState<Record<string, SavedPageState>>({});
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [activeWordId, setActiveWordId] = useState<string | null>(null);
  const [hoveredWordId, setHoveredWordId] = useState<string | null>(null);
  const [selectionSource, setSelectionSource] = useState<'image' | 'editor' | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [splitPercent, setSplitPercent] = useState<number>(48);
  const [isResizing, setIsResizing] = useState(false);
  const [isDrawingNewBox, setIsDrawingNewBox] = useState(false);
  const [pendingLinkWordId, setPendingLinkWordId] = useState<string | null>(null);
  const [resetNonce, setResetNonce] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  // Load dataset + saved state
  useEffect(() => {
    let cancelled = false;

    async function loadAll() {
      try {
        const res = await fetch('/data/pages.json');
        if (!res.ok) throw new Error(`Napaka pri nalaganju pages.json (${res.status})`);
        const data = (await res.json()) as DocumentDataset;

        // Try loading saved state from local dev API, fall back to static snapshot + localStorage
        let loadedSaved: SavedAppState = { pages: {} };
        try {
          const apiRes = await fetch('/api/state');
          const ct = apiRes.headers.get('content-type') ?? '';
          if (apiRes.ok && ct.includes('application/json')) {
            const parsed = (await apiRes.json()) as Partial<SavedAppState>;
            if (parsed && parsed.pages) loadedSaved = { pages: parsed.pages };
          } else {
            const staticRes = await fetch('/data/saved-state.json');
            const staticCt = staticRes.headers.get('content-type') ?? '';
            if (staticRes.ok && staticCt.includes('application/json')) {
              const parsed = (await staticRes.json()) as Partial<SavedAppState>;
              if (parsed && parsed.pages) loadedSaved = { pages: parsed.pages };
            }
          }
        } catch {
          // ignore if static build
        }

        try {
          const lsRaw = localStorage.getItem(LS_KEY);
          if (lsRaw) {
            const lsParsed = JSON.parse(lsRaw) as Partial<SavedAppState>;
            if (lsParsed?.pages) {
              // Merge preferring newer updatedAt
              for (const [pid, st] of Object.entries(lsParsed.pages)) {
                const existing = loadedSaved.pages[pid];
                if (!existing || (st.updatedAt ?? 0) > (existing.updatedAt ?? 0)) {
                  loadedSaved.pages[pid] = st;
                }
              }
            }
          }
        } catch {
          // ignore storage errors
        }

        if (!cancelled) {
          setDataset(data);
          setSavedPages(loadedSaved.pages);
        }
      } catch (err) {
        if (!cancelled) setLoadError(String(err));
      }
    }

    loadAll();
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist savedPages (debounced) to localStorage + local disk API
  const persistState = useCallback((nextPages: Record<string, SavedPageState>) => {
    setSaveStatus('saving');
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);

    saveTimerRef.current = window.setTimeout(async () => {
      const payload: SavedAppState = { pages: nextPages };
      try {
        localStorage.setItem(LS_KEY, JSON.stringify(payload));
      } catch {
        // quota fallback
      }
      try {
        await fetch('/api/state', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch {
        // static server mode
      }
      setSaveStatus('saved');
    }, 400);
  }, []);

  // Draggable split pane divider
  useEffect(() => {
    if (!isResizing) return;

    const onMove = (e: MouseEvent) => {
      const el = mainRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const pct = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 100;
      setSplitPercent(Math.max(28, Math.min(72, pct)));
    };

    const onUp = () => setIsResizing(false);

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isResizing]);

  // Keyboard navigation between pages (Alt+Left / Alt+Right) & Escape cancels box drawing
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isDrawingNewBox) {
        setIsDrawingNewBox(false);
      }
      if (e.altKey && e.key === 'ArrowLeft' && dataset) {
        e.preventDefault();
        setCurrentPageIdx((i) => Math.max(0, i - 1));
      }
      if (e.altKey && e.key === 'ArrowRight' && dataset) {
        e.preventDefault();
        setCurrentPageIdx((i) => Math.min(dataset.pages.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dataset, isDrawingNewBox]);

  const currentPage = dataset?.pages[currentPageIdx] ?? null;

  const currentSaved = currentPage ? savedPages[currentPage.id] : undefined;

  const activeWords: WordItem[] = useMemo(() => {
    if (!currentPage) return [];
    return currentSaved?.words ?? currentPage.words;
  }, [currentPage, currentSaved]);

  const initialEditorDoc: JSONContent = useMemo(() => {
    if (!currentPage) return { type: 'doc', content: [{ type: 'paragraph' }] };
    return currentSaved?.doc ?? buildInitialDoc(currentPage);
    // Intentionally keyed on page id + resetNonce so live edits don't reset the editor
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage?.id, resetNonce]);

  const currentTitle = currentSaved?.title ?? currentPage?.title ?? '';

  const liveWordTexts = useMemo(() => {
    const doc = currentSaved?.doc ?? (currentPage ? buildInitialDoc(currentPage) : undefined);
    return extractWordTextMap(doc);
  }, [currentSaved?.doc, currentPage]);

  const handlePageChange = (nextIdx: number) => {
    if (!dataset) return;
    const bounded = Math.max(0, Math.min(dataset.pages.length - 1, nextIdx));
    setCurrentPageIdx(bounded);
    setActiveWordId(null);
    setHoveredWordId(null);
    setSelectionSource(null);
    setIsDrawingNewBox(false);
  };

  const handleSelectFromImage = useCallback((wordId: string) => {
    setSelectionSource('image');
    setActiveWordId(wordId);
  }, []);

  const handleSelectFromEditor = useCallback((wordId: string | null) => {
    setSelectionSource('editor');
    setActiveWordId(wordId);
  }, []);

  const updateCurrentPageSaved = useCallback(
    (updater: (prev: SavedPageState) => SavedPageState) => {
      if (!currentPage) return;
      setSavedPages((prev) => {
        const cur = prev[currentPage.id] ?? {};
        const nextPage = { ...updater(cur), updatedAt: Date.now() };
        const nextAll = { ...prev, [currentPage.id]: nextPage };
        persistState(nextAll);
        return nextAll;
      });
    },
    [currentPage, persistState]
  );

  const handleDocChange = useCallback(
    (doc: JSONContent) => {
      updateCurrentPageSaved((prev) => ({ ...prev, doc }));
    },
    [updateCurrentPageSaved]
  );

  const handleTitleChange = useCallback(
    (title: string) => {
      updateCurrentPageSaved((prev) => ({ ...prev, title }));
    },
    [updateCurrentPageSaved]
  );

  const handleUpdateWordBBox = useCallback(
    (wordId: string, bbox: BBox) => {
      if (!currentPage) return;
      updateCurrentPageSaved((prev) => {
        const baseWords = prev.words ?? currentPage.words;
        const nextWords = baseWords.map((w) => (w.id === wordId ? { ...w, bbox } : w));
        return { ...prev, words: nextWords };
      });
    },
    [currentPage, updateCurrentPageSaved]
  );

  const handleFinishDrawNewBox = useCallback(
    (bbox: BBox) => {
      if (!currentPage) return;
      const newId = `p${currentPage.pageNumber}-u${Date.now().toString(36)}`;
      const newWord: WordItem = {
        id: newId,
        text: 'Nova povezava',
        line: 0,
        bbox,
      };
      updateCurrentPageSaved((prev) => {
        const baseWords = prev.words ?? currentPage.words;
        return { ...prev, words: [...baseWords, newWord] };
      });
      setIsDrawingNewBox(false);
      setPendingLinkWordId(newId);
      setSelectionSource('image');
      setActiveWordId(newId);
    },
    [currentPage, updateCurrentPageSaved]
  );

  const handleResetPage = useCallback(() => {
    if (!currentPage) return;
    if (!window.confirm(`Ponastavim "${currentTitle}" na izvirno digitalizacijo?`)) return;
    setSavedPages((prev) => {
      const next = { ...prev };
      delete next[currentPage.id];
      persistState(next);
      return next;
    });
    setActiveWordId(null);
    setResetNonce((n) => n + 1);
  }, [currentPage, currentTitle, persistState]);

  if (loadError) {
    return (
      <div className="app-loading">
        <p>Napaka pri nalaganju zapisov: {loadError}</p>
      </div>
    );
  }

  if (!dataset || !currentPage) {
    return (
      <div className="app-loading">
        <BookOpen size={28} />
        <p>Nalagam digitalizirane zapise...</p>
      </div>
    );
  }

  return (
    <div className={`app-shell ${isResizing ? 'is-resizing' : ''}`}>
      {/* Compact Archival Header */}
      <header className="app-header">
        <div className="brand">
          <div className="brand__icon">
            <BookOpen size={17} />
          </div>
          <div className="brand__text">
            <h1>{dataset.documentTitle}</h1>
            <span className="brand__sub">
              <Link2 size={11} /> Sinhronizirana digitalizacija rokopisa
            </span>
          </div>
        </div>

        {/* Page Switcher */}
        <nav className="page-nav" aria-label="Strani rokopisa">
          <button
            type="button"
            className="page-nav__arrow"
            disabled={currentPageIdx === 0}
            onClick={() => handlePageChange(currentPageIdx - 1)}
            title="Prejšnja stran (Alt + ←)"
          >
            <ChevronLeft size={16} />
          </button>

          <div className="page-pills">
            {dataset.pages.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                className={`page-pill ${idx === currentPageIdx ? 'is-active' : ''}`}
                onClick={() => handlePageChange(idx)}
                title={`${savedPages[p.id]?.title ?? p.title} (${p.sourceFile})`}
              >
                {p.pageNumber}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="page-nav__arrow"
            disabled={currentPageIdx === dataset.pages.length - 1}
            onClick={() => handlePageChange(currentPageIdx + 1)}
            title="Naslednja stran (Alt + →)"
          >
            <ChevronRight size={16} />
          </button>

          <span className="page-counter">
            Stran <strong>{currentPage.pageNumber}</strong> / {dataset.pages.length}
          </span>
        </nav>

        <div className="header-right">
          <span className="header-tip">Klikni besedo levo ali desno</span>
        </div>
      </header>

      {/* Main Split-Pane Workspace */}
      <main className="workspace" ref={mainRef}>
        <div className="workspace__left" style={{ width: `${splitPercent}%` }}>
          <ImagePane
            imageSrc={currentPage.image}
            imageWidth={currentPage.width}
            imageHeight={currentPage.height}
            sourceFile={currentPage.sourceFile}
            words={activeWords}
            liveWordTexts={liveWordTexts}
            activeWordId={activeWordId}
            hoveredWordId={hoveredWordId}
            selectionSource={selectionSource}
            isDrawingNewBox={isDrawingNewBox}
            onSelectWord={handleSelectFromImage}
            onHoverWord={setHoveredWordId}
            onUpdateWordBBox={handleUpdateWordBBox}
            onFinishDrawNewBox={handleFinishDrawNewBox}
            onCancelDrawNewBox={() => setIsDrawingNewBox(false)}
          />
        </div>

        <div
          className="split-divider"
          role="separator"
          aria-orientation="vertical"
          title="Povleci za spremembo širine (dvojni klik za 50/50)"
          onMouseDown={() => setIsResizing(true)}
          onDoubleClick={() => setSplitPercent(50)}
        >
          <div className="split-divider__grip" />
        </div>

        <div className="workspace__right" style={{ width: `${100 - splitPercent}%` }}>
          <EditorPane
            key={`${currentPage.id}-${resetNonce}`}
            pageId={currentPage.id}
            pageTitle={currentTitle}
            initialContent={initialEditorDoc}
            words={activeWords}
            activeWordId={activeWordId}
            hoveredWordId={hoveredWordId}
            selectionSource={selectionSource}
            saveStatus={saveStatus}
            isDrawingNewBox={isDrawingNewBox}
            pendingLinkWordId={pendingLinkWordId}
            onTitleChange={handleTitleChange}
            onDocChange={handleDocChange}
            onSelectWord={handleSelectFromEditor}
            onHoverWord={setHoveredWordId}
            onStartDrawNewBox={() => setIsDrawingNewBox((v) => !v)}
            onConsumePendingLink={() => setPendingLinkWordId(null)}
            onResetPage={handleResetPage}
            onExportCurrentDocx={() =>
              exportToDocx([currentPage], savedPages, `Ignac-stran-${currentPage.pageNumber}.docx`, true)
            }
            onExportAllDocx={() =>
              exportToDocx(dataset.pages, savedPages, 'Ignac-zapisi-vse-strani.docx', true)
            }
            onExportAllTxt={() =>
              exportToTxt(dataset.pages, savedPages, 'Ignac-zapisi-vse-strani.txt')
            }
          />
        </div>
      </main>
    </div>
  );
}
