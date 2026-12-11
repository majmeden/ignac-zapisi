import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JSONContent } from '@tiptap/react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  Link2,
  Link2Off,
} from 'lucide-react';
import { ImagePane } from './components/ImagePane';
import { EditorPane } from './components/EditorPane';
import {
  buildInitialDoc,
  exportToDocx,
  exportToTxt,
  extractWordTextMap,
} from './utils/docBuilder';
import type { BBox, DocumentDataset, SavedAppState, SavedPageState, WordItem } from './types';

const LS_KEY = 'ignac-zapisi-state-v2';

type ViewMode = 'scroll' | 'single';

export default function App() {
  const [dataset, setDataset] = useState<DocumentDataset | null>(null);
  const [savedPages, setSavedPages] = useState<Record<string, SavedPageState>>({});
  const [viewMode, setViewMode] = useState<ViewMode>('scroll');
  const [syncScroll, setSyncScroll] = useState<boolean>(true);
  const [currentPageIdx, setCurrentPageIdx] = useState(0);
  const [activeWordId, setActiveWordId] = useState<string | null>(null);
  const [hoveredWordId, setHoveredWordId] = useState<string | null>(null);
  const [selectionSource, setSelectionSource] = useState<'image' | 'editor' | 'jump' | null>(null);
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [splitPercent, setSplitPercent] = useState<number>(48);
  const [isResizing, setIsResizing] = useState(false);
  const [drawingTargetPageId, setDrawingTargetPageId] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<{ pageId: string; wordId: string } | null>(null);
  const [resetNoncesByPage, setResetNoncesByPage] = useState<Record<string, number>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const saveTimerRef = useRef<number | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);

  // Scroll containers & per-page DOM refs for smooth multi-page scroll sync + jump-to-page
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const rightScrollRef = useRef<HTMLDivElement>(null);
  const leftPageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const rightPageRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollLockRef = useRef<{ source: 'left' | 'right' | 'programmatic' | null; until: number }>({
    source: null,
    until: 0,
  });

  // Load dataset + saved state
  useEffect(() => {
    let cancelled = false;

    async function loadAll() {
      try {
        const res = await fetch('/data/pages.json');
        if (!res.ok) throw new Error(`Napaka pri nalaganju pages.json (${res.status})`);
        const data = (await res.json()) as DocumentDataset;

        let loadedSaved: SavedAppState = { pages: {} };
        try {
          const apiRes = await fetch('/api/state');
          if (apiRes.ok) {
            const parsed = (await apiRes.json()) as Partial<SavedAppState>;
            if (parsed && parsed.pages) loadedSaved = { pages: parsed.pages };
          }
        } catch {
          // ignore if static build
        }

        try {
          const lsRaw = localStorage.getItem(LS_KEY);
          if (lsRaw) {
            const lsParsed = JSON.parse(lsRaw) as Partial<SavedAppState>;
            if (lsParsed?.pages) {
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

  const allPages = dataset?.pages ?? [];
  const currentPage = allPages[currentPageIdx] ?? null;

  const displayedPages = useMemo(() => {
    if (!dataset) return [];
    return viewMode === 'scroll' ? dataset.pages : currentPage ? [currentPage] : [];
  }, [dataset, viewMode, currentPage]);

  // Precompute per-page words, titles, initial TipTap docs (stable across typing!), and live word texts
  const wordsByPage = useMemo(() => {
    const out: Record<string, WordItem[]> = {};
    for (const p of allPages) {
      out[p.id] = savedPages[p.id]?.words ?? p.words;
    }
    return out;
  }, [allPages, savedPages]);

  const titlesByPage = useMemo(() => {
    const out: Record<string, string> = {};
    for (const p of allPages) {
      out[p.id] = savedPages[p.id]?.title ?? p.title;
    }
    return out;
  }, [allPages, savedPages]);

  const initialDocsRef = useRef<Record<string, { nonce: number; doc: JSONContent }>>({});
  const initialDocsByPage = useMemo(() => {
    const out: Record<string, JSONContent> = {};
    for (const p of allPages) {
      const nonce = resetNoncesByPage[p.id] ?? 0;
      const cached = initialDocsRef.current[p.id];
      if (!cached || cached.nonce !== nonce) {
        const doc = savedPages[p.id]?.doc ?? buildInitialDoc(p);
        initialDocsRef.current[p.id] = { nonce, doc };
      }
      out[p.id] = initialDocsRef.current[p.id].doc;
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allPages, resetNoncesByPage]);

  const liveWordTextsByPage = useMemo(() => {
    const out: Record<string, Record<string, string>> = {};
    for (const p of allPages) {
      const doc = savedPages[p.id]?.doc ?? initialDocsByPage[p.id];
      out[p.id] = extractWordTextMap(doc);
    }
    return out;
  }, [allPages, savedPages, initialDocsByPage]);

  // Helper: scroll both panes smoothly to a given page index in continuous scroll mode
  const scrollBothPanesToPage = useCallback(
    (pageId: string, behavior: ScrollBehavior = 'smooth') => {
      scrollLockRef.current = { source: 'programmatic', until: performance.now() + 650 };

      const leftScroller = leftScrollRef.current;
      const leftEl = leftPageRefs.current[pageId];
      if (leftScroller && leftEl) {
        const top =
          leftScroller.scrollTop +
          (leftEl.getBoundingClientRect().top - leftScroller.getBoundingClientRect().top) -
          16;
        leftScroller.scrollTo({ top: Math.max(0, top), behavior });
      }

      const rightScroller = rightScrollRef.current;
      const rightEl = rightPageRefs.current[pageId];
      if (rightScroller && rightEl) {
        const top =
          rightScroller.scrollTop +
          (rightEl.getBoundingClientRect().top - rightScroller.getBoundingClientRect().top) -
          20;
        rightScroller.scrollTo({ top: Math.max(0, top), behavior });
      }
    },
    []
  );

  // Page-aligned synchronized scrolling between left & right panes
  const handlePaneScroll = useCallback(
    (side: 'left' | 'right') => {
      if (viewMode !== 'scroll' || allPages.length <= 1) return;

      const now = performance.now();
      const lock = scrollLockRef.current;
      if (lock.source && lock.source !== side && now < lock.until) {
        return;
      }

      const srcScroller = side === 'left' ? leftScrollRef.current : rightScrollRef.current;
      const dstScroller = side === 'left' ? rightScrollRef.current : leftScrollRef.current;
      const srcRefs = side === 'left' ? leftPageRefs.current : rightPageRefs.current;
      const dstRefs = side === 'left' ? rightPageRefs.current : leftPageRefs.current;
      if (!srcScroller) return;

      const srcRect = srcScroller.getBoundingClientRect();
      // Anchor line 28% down from top of viewport feels natural while reading
      const anchorY = srcRect.top + srcRect.height * 0.28;

      let activeIdx = 0;
      let progress = 0;

      for (let i = 0; i < allPages.length; i++) {
        const el = srcRefs[allPages[i].id];
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.top <= anchorY && r.bottom >= anchorY) {
          activeIdx = i;
          progress = (anchorY - r.top) / Math.max(1, r.height);
          break;
        }
        if (r.top > anchorY) {
          activeIdx = Math.max(0, i - 1);
          progress = 1;
          break;
        }
        activeIdx = i;
        progress = 1;
      }

      setCurrentPageIdx((prev) => (prev === activeIdx ? prev : activeIdx));

      if (syncScroll && dstScroller) {
        const targetPage = allPages[activeIdx];
        const dstEl = dstRefs[targetPage.id];
        if (dstEl) {
          scrollLockRef.current = { source: side, until: now + 90 };
          const dstRect = dstScroller.getBoundingClientRect();
          const dstElRect = dstEl.getBoundingClientRect();
          const dstElTopInScroll = dstScroller.scrollTop + (dstElRect.top - dstRect.top);
          const targetScrollTop =
            dstElTopInScroll + progress * dstElRect.height - dstRect.height * 0.28;
          dstScroller.scrollTop = Math.max(0, targetScrollTop);
        }
      }
    },
    [viewMode, allPages, syncScroll]
  );

  const handlePageChange = useCallback(
    (nextIdx: number) => {
      if (!dataset) return;
      const bounded = Math.max(0, Math.min(dataset.pages.length - 1, nextIdx));
      setCurrentPageIdx(bounded);
      setDrawingTargetPageId(null);

      if (viewMode === 'scroll') {
        scrollBothPanesToPage(dataset.pages[bounded].id, 'smooth');
      } else {
        setActiveWordId(null);
        setHoveredWordId(null);
        setSelectionSource(null);
      }
    },
    [dataset, viewMode, scrollBothPanesToPage]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && drawingTargetPageId) {
        setDrawingTargetPageId(null);
      }
      if (e.altKey && e.key === 'ArrowLeft' && dataset) {
        e.preventDefault();
        handlePageChange(currentPageIdx - 1);
      }
      if (e.altKey && e.key === 'ArrowRight' && dataset) {
        e.preventDefault();
        handlePageChange(currentPageIdx + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dataset, drawingTargetPageId, currentPageIdx, handlePageChange]);

  const handleSelectFromImage = useCallback(
    (pageId: string, wordId: string) => {
      scrollLockRef.current = { source: 'programmatic', until: performance.now() + 650 };
      const idx = allPages.findIndex((p) => p.id === pageId);
      if (idx !== -1) setCurrentPageIdx(idx);
      setSelectionSource('image');
      setActiveWordId(wordId);
    },
    [allPages]
  );

  const handleSelectFromEditor = useCallback(
    (pageId: string, wordId: string | null) => {
      scrollLockRef.current = { source: 'programmatic', until: performance.now() + 650 };
      const idx = allPages.findIndex((p) => p.id === pageId);
      if (idx !== -1) setCurrentPageIdx(idx);
      setSelectionSource('editor');
      setActiveWordId(wordId);
    },
    [allPages]
  );

  const updatePageSaved = useCallback(
    (pageId: string, updater: (prev: SavedPageState) => SavedPageState) => {
      setSavedPages((prev) => {
        const cur = prev[pageId] ?? {};
        const nextPage = { ...updater(cur), updatedAt: Date.now() };
        const nextAll = { ...prev, [pageId]: nextPage };
        persistState(nextAll);
        return nextAll;
      });
    },
    [persistState]
  );

  const handleDocChange = useCallback(
    (pageId: string, doc: JSONContent) => {
      updatePageSaved(pageId, (prev) => ({ ...prev, doc }));
    },
    [updatePageSaved]
  );

  const handleTitleChange = useCallback(
    (pageId: string, title: string) => {
      updatePageSaved(pageId, (prev) => ({ ...prev, title }));
    },
    [updatePageSaved]
  );

  const handleUpdateWordBBox = useCallback(
    (pageId: string, wordId: string, bbox: BBox) => {
      const page = allPages.find((p) => p.id === pageId);
      if (!page) return;
      updatePageSaved(pageId, (prev) => {
        const baseWords = prev.words ?? page.words;
        const nextWords = baseWords.map((w) => (w.id === wordId ? { ...w, bbox } : w));
        return { ...prev, words: nextWords };
      });
    },
    [allPages, updatePageSaved]
  );

  const handleToggleUncertain = useCallback(
    (pageId: string, wordId: string) => {
      const page = allPages.find((p) => p.id === pageId);
      if (!page) return;
      updatePageSaved(pageId, (prev) => {
        const baseWords = prev.words ?? page.words;
        const nextWords = baseWords.map((w) =>
          w.id === wordId ? { ...w, uncertain: !w.uncertain } : w
        );
        return { ...prev, words: nextWords };
      });
    },
    [allPages, updatePageSaved]
  );

  const handleJumpUncertain = useCallback(
    (dir: 1 | -1) => {
      const uncertainList: { pageIdx: number; pageId: string; wordId: string }[] = [];
      for (const p of displayedPages) {
        const pIdx = allPages.findIndex((ap) => ap.id === p.id);
        for (const w of wordsByPage[p.id] ?? p.words) {
          if (w.uncertain) {
            uncertainList.push({ pageIdx: pIdx, pageId: p.id, wordId: w.id });
          }
        }
      }
      if (uncertainList.length === 0) return;

      const curIdx = uncertainList.findIndex((u) => u.wordId === activeWordId);
      const nextIdx =
        curIdx === -1
          ? dir === 1
            ? 0
            : uncertainList.length - 1
          : (curIdx + dir + uncertainList.length) % uncertainList.length;

      const target = uncertainList[nextIdx];
      scrollLockRef.current = { source: 'programmatic', until: performance.now() + 700 };
      if (target.pageIdx !== -1) setCurrentPageIdx(target.pageIdx);
      setSelectionSource('jump');
      setActiveWordId(target.wordId);
    },
    [displayedPages, allPages, wordsByPage, activeWordId]
  );

  const handleFinishDrawNewBox = useCallback(
    (pageId: string, bbox: BBox) => {
      const page = allPages.find((p) => p.id === pageId);
      if (!page) return;
      const newId = `p${page.pageNumber}-u${Date.now().toString(36)}`;
      const newWord: WordItem = {
        id: newId,
        text: 'Nova povezava',
        line: 0,
        bbox,
      };
      updatePageSaved(pageId, (prev) => {
        const baseWords = prev.words ?? page.words;
        return { ...prev, words: [...baseWords, newWord] };
      });
      setDrawingTargetPageId(null);
      setPendingLink({ pageId, wordId: newId });
      setSelectionSource('image');
      setActiveWordId(newId);
    },
    [allPages, updatePageSaved]
  );

  const handleResetPage = useCallback(
    (pageId: string) => {
      const page = allPages.find((p) => p.id === pageId);
      if (!page) return;
      const title = titlesByPage[pageId] ?? page.title;
      if (!window.confirm(`Ponastavim "${title}" na izvirno digitalizacijo?`)) return;
      setSavedPages((prev) => {
        const next = { ...prev };
        delete next[pageId];
        persistState(next);
        return next;
      });
      delete initialDocsRef.current[pageId];
      setResetNoncesByPage((prev) => ({ ...prev, [pageId]: (prev[pageId] ?? 0) + 1 }));
    },
    [allPages, titlesByPage, persistState]
  );

  const handleToggleViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    if (mode === 'scroll' && currentPage) {
      requestAnimationFrame(() => {
        scrollBothPanesToPage(currentPage.id, 'auto');
      });
    }
  };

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
                title={`${titlesByPage[p.id] ?? p.title} (${p.sourceFile})`}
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

        {/* View Mode + Scroll Sync Controls */}
        <div className="header-right">
          <div className="view-toggle" role="group" aria-label="Način prikaza strani">
            <button
              type="button"
              className={`view-toggle__btn ${viewMode === 'scroll' ? 'is-active' : ''}`}
              onClick={() => handleToggleViewMode('scroll')}
              title="Neprekinjeno drsenje skozi vseh 7 strani"
            >
              <Layers size={13} />
              <span>Vse strani</span>
            </button>
            <button
              type="button"
              className={`view-toggle__btn ${viewMode === 'single' ? 'is-active' : ''}`}
              onClick={() => handleToggleViewMode('single')}
              title="Prikaz ene strani naenkrat"
            >
              <FileText size={13} />
              <span>1 stran</span>
            </button>
          </div>

          {viewMode === 'scroll' && (
            <button
              type="button"
              className={`sync-pill ${syncScroll ? 'is-active' : ''}`}
              onClick={() => setSyncScroll((v) => !v)}
              title={
                syncScroll
                  ? 'Sinhroniziran pomik je vključen (slika in tekst se pomikata skupaj)'
                  : 'Sinhroniziran pomik je izključen (neodvisno drsenje)'
              }
            >
              {syncScroll ? <Link2 size={13} /> : <Link2Off size={13} />}
              <span>Sinhron pomik</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split-Pane Workspace */}
      <main className="workspace" ref={mainRef}>
        <div className="workspace__left" style={{ width: `${splitPercent}%` }}>
          <ImagePane
            pages={displayedPages}
            wordsByPage={wordsByPage}
            liveWordTextsByPage={liveWordTextsByPage}
            activeWordId={activeWordId}
            hoveredWordId={hoveredWordId}
            selectionSource={selectionSource}
            isDrawingNewBox={Boolean(drawingTargetPageId)}
            drawingTargetPageId={drawingTargetPageId}
            scrollContainerRef={leftScrollRef}
            pageElRefs={leftPageRefs}
            onScroll={() => handlePaneScroll('left')}
            onSelectWord={handleSelectFromImage}
            onHoverWord={setHoveredWordId}
            onUpdateWordBBox={handleUpdateWordBBox}
            onFinishDrawNewBox={handleFinishDrawNewBox}
            onCancelDrawNewBox={() => setDrawingTargetPageId(null)}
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
            pages={displayedPages}
            totalPages={dataset.pages.length}
            currentPageId={currentPage.id}
            titlesByPage={titlesByPage}
            initialDocsByPage={initialDocsByPage}
            wordsByPage={wordsByPage}
            liveWordTextsByPage={liveWordTextsByPage}
            resetNoncesByPage={resetNoncesByPage}
            activeWordId={activeWordId}
            hoveredWordId={hoveredWordId}
            selectionSource={selectionSource}
            saveStatus={saveStatus}
            isDrawingNewBox={Boolean(drawingTargetPageId)}
            pendingLink={pendingLink}
            scrollContainerRef={rightScrollRef}
            pageElRefs={rightPageRefs}
            onScroll={() => handlePaneScroll('right')}
            onTitleChange={handleTitleChange}
            onDocChange={handleDocChange}
            onSelectWord={handleSelectFromEditor}
            onHoverWord={setHoveredWordId}
            onToggleUncertain={handleToggleUncertain}
            onJumpUncertain={handleJumpUncertain}
            onStartDrawNewBox={(pid) =>
              setDrawingTargetPageId((cur) => (cur === pid ? null : pid))
            }
            onConsumePendingLink={() => setPendingLink(null)}
            onResetPage={handleResetPage}
            onExportCurrentDocx={() =>
              exportToDocx(
                [currentPage],
                savedPages,
                `Ignac-stran-${currentPage.pageNumber}.docx`,
                true
              )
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
