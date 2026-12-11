import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Move,
  RotateCcw,
  SquareDashedMousePointer,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BBox, OverlayMode, PageData, WordItem } from '../types';

interface ImagePaneProps {
  pages: PageData[];
  wordsByPage: Record<string, WordItem[]>;
  liveWordTextsByPage: Record<string, Record<string, string>>;
  activeWordId: string | null;
  hoveredWordId: string | null;
  selectionSource: 'image' | 'editor' | 'jump' | null;
  isDrawingNewBox: boolean;
  drawingTargetPageId: string | null;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
  pageElRefs: React.MutableRefObject<Record<string, HTMLDivElement | null>>;
  onScroll?: () => void;
  onSelectWord: (pageId: string, wordId: string) => void;
  onHoverWord: (wordId: string | null) => void;
  onUpdateWordBBox: (pageId: string, wordId: string, bbox: BBox) => void;
  onFinishDrawNewBox: (pageId: string, bbox: BBox) => void;
  onCancelDrawNewBox: () => void;
}

type DragMode =
  | { type: 'move'; pageId: string; wordId: string; startX: number; startY: number; orig: BBox }
  | {
      type: 'resize';
      pageId: string;
      wordId: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      orig: BBox;
    }
  | { type: 'draw'; pageId: string; startX: number; startY: number; current: BBox }
  | { type: 'pan'; startClientX: number; startClientY: number; scrollLeft: number; scrollTop: number };

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export const ImagePane: React.FC<ImagePaneProps> = ({
  pages,
  wordsByPage,
  liveWordTextsByPage,
  activeWordId,
  hoveredWordId,
  selectionSource,
  isDrawingNewBox,
  drawingTargetPageId,
  scrollContainerRef,
  pageElRefs,
  onScroll,
  onSelectWord,
  onHoverWord,
  onUpdateWordBBox,
  onFinishDrawNewBox,
  onCancelDrawNewBox,
}) => {
  const stageRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const [zoom, setZoom] = useState<number>(1);
  const [fitMode, setFitMode] = useState<'width' | 'manual'>('width');
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('all');
  const [editBoxes, setEditBoxes] = useState<boolean>(false);
  const [autoCenter, setAutoCenter] = useState<boolean>(true);
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [drag, setDrag] = useState<DragMode | null>(null);
  const [previewBBox, setPreviewBBox] = useState<{ pageId: string; wordId: string; bbox: BBox } | null>(
    null
  );

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(Math.max(240, entry.contentRect.width - 40));
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [scrollContainerRef]);

  const renderWidth = useMemo(() => {
    return Math.round(fitMode === 'width' ? containerWidth : containerWidth * zoom);
  }, [containerWidth, fitMode, zoom]);

  const totalWordCount = useMemo(
    () => pages.reduce((acc, p) => acc + (wordsByPage[p.id]?.length ?? p.words.length), 0),
    [pages, wordsByPage]
  );

  // Locate active word across all displayed pages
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

  // Auto-scroll manuscript smoothly to center the active word whenever triggered from the editor or review jump
  useEffect(() => {
    if (!activeWordId || !autoCenter) return;
    if (selectionSource !== 'editor' && selectionSource !== 'jump') return;
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

    const boxEl = scroller.querySelector(
      `[data-box-word-id="${CSS.escape(activeWordId)}"]`
    ) as HTMLElement | null;
    if (!boxEl) return;

    const scrollerRect = scroller.getBoundingClientRect();
    const boxRect = boxEl.getBoundingClientRect();

    const targetLeft =
      scroller.scrollLeft + (boxRect.left - scrollerRect.left) + boxRect.width / 2 - scroller.clientWidth / 2;
    const targetTop =
      scroller.scrollTop + (boxRect.top - scrollerRect.top) + boxRect.height / 2 - scroller.clientHeight / 2;

    scroller.scrollTo({
      left: Math.max(0, targetLeft),
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeWordId, selectionSource, autoCenter, scrollContainerRef, renderWidth]);

  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setFitMode('manual');
    setZoom((z) => clamp(Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2)), 0.55, 3.2));
  }, []);

  const getNormalizedCoords = (pageId: string, clientX: number, clientY: number) => {
    const stage = stageRefs.current[pageId];
    if (!stage) return { nx: 0, ny: 0 };
    const rect = stage.getBoundingClientRect();
    return {
      nx: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      ny: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  };

  useEffect(() => {
    if (!drag) return;

    const onMove = (e: MouseEvent) => {
      if (drag.type === 'pan') {
        const scroller = scrollContainerRef.current;
        if (!scroller) return;
        scroller.scrollLeft = drag.scrollLeft - (e.clientX - drag.startClientX);
        scroller.scrollTop = drag.scrollTop - (e.clientY - drag.startClientY);
        return;
      }

      const { nx, ny } = getNormalizedCoords(drag.pageId, e.clientX, e.clientY);

      if (drag.type === 'move') {
        const dx = nx - drag.startX;
        const dy = ny - drag.startY;
        const [ox, oy, ow, oh] = drag.orig;
        const next: BBox = [clamp(ox + dx, 0, 1 - ow), clamp(oy + dy, 0, 1 - oh), ow, oh];
        setPreviewBBox({ pageId: drag.pageId, wordId: drag.wordId, bbox: next });
      } else if (drag.type === 'resize') {
        const [ox, oy, ow, oh] = drag.orig;
        let x0 = ox;
        let y0 = oy;
        let x1 = ox + ow;
        let y1 = oy + oh;

        if (drag.corner.includes('w')) x0 = clamp(nx, 0, x1 - 0.01);
        if (drag.corner.includes('e')) x1 = clamp(nx, x0 + 0.01, 1);
        if (drag.corner.includes('n')) y0 = clamp(ny, 0, y1 - 0.008);
        if (drag.corner.includes('s')) y1 = clamp(ny, y0 + 0.008, 1);

        const next: BBox = [x0, y0, x1 - x0, y1 - y0];
        setPreviewBBox({ pageId: drag.pageId, wordId: drag.wordId, bbox: next });
      } else if (drag.type === 'draw') {
        const x0 = Math.min(drag.startX, nx);
        const y0 = Math.min(drag.startY, ny);
        const x1 = Math.max(drag.startX, nx);
        const y1 = Math.max(drag.startY, ny);
        setDrag({
          ...drag,
          current: [x0, y0, Math.max(0.005, x1 - x0), Math.max(0.005, y1 - y0)],
        });
      }
    };

    const onUp = () => {
      if (drag.type === 'move' || drag.type === 'resize') {
        if (previewBBox) {
          onUpdateWordBBox(previewBBox.pageId, previewBBox.wordId, previewBBox.bbox);
        }
        setPreviewBBox(null);
      } else if (drag.type === 'draw') {
        const [, , w, h] = drag.current;
        if (w > 0.012 && h > 0.008) {
          onFinishDrawNewBox(drag.pageId, drag.current);
        } else {
          onCancelDrawNewBox();
        }
      }
      setDrag(null);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [drag, previewBBox, scrollContainerRef, onUpdateWordBBox, onFinishDrawNewBox, onCancelDrawNewBox]);

  const handleStageMouseDown = (pageId: string, e: React.MouseEvent) => {
    if (isDrawingNewBox) {
      if (drawingTargetPageId && drawingTargetPageId !== pageId) return;
      e.preventDefault();
      const { nx, ny } = getNormalizedCoords(pageId, e.clientX, e.clientY);
      setDrag({ type: 'draw', pageId, startX: nx, startY: ny, current: [nx, ny, 0.001, 0.001] });
      return;
    }

    if (e.button === 1 || (e.button === 0 && e.target === stageRefs.current[pageId])) {
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      setDrag({
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        scrollLeft: scroller.scrollLeft,
        scrollTop: scroller.scrollTop,
      });
    }
  };

  const handleZoomIn = () => {
    setFitMode('manual');
    setZoom((z) => clamp(Number((z + 0.25).toFixed(2)), 0.55, 3.2));
  };

  const handleZoomOut = () => {
    setFitMode('manual');
    setZoom((z) => clamp(Number((z - 0.25).toFixed(2)), 0.55, 3.2));
  };

  const handleZoomFit = () => {
    setFitMode('width');
    setZoom(1);
  };

  return (
    <section className="image-pane" aria-label="Slike rokopisa">
      {/* Top Control Bar */}
      <div className="pane-toolbar pane-toolbar--dark">
        <div className="toolbar-group">
          <span className="pane-badge">
            {pages.length === 1 ? pages[0].sourceFile : `${pages.length} strani`}
          </span>
          <span className="pane-meta">{totalWordCount} povezanih besed</span>
        </div>

        <div className="toolbar-group">
          <button
            type="button"
            className={`icon-btn icon-btn--dark ${overlayMode === 'all' ? 'is-active' : ''}`}
            onClick={() =>
              setOverlayMode((m) => (m === 'all' ? 'hover' : m === 'hover' ? 'active' : 'all'))
            }
            title={
              overlayMode === 'all'
                ? 'Prikaz: vsi okvirčki besed (klik za spremembo)'
                : overlayMode === 'hover'
                  ? 'Prikaz: ob prehodu z miško (klik za spremembo)'
                  : 'Prikaz: samo označena beseda (klik za spremembo)'
            }
          >
            {overlayMode === 'active' ? <EyeOff size={15} /> : <Eye size={15} />}
            <span className="btn-label">
              {overlayMode === 'all'
                ? 'Vsi okvirčki'
                : overlayMode === 'hover'
                  ? 'Ob prehodu'
                  : 'Samo aktivna'}
            </span>
          </button>

          <button
            type="button"
            className={`icon-btn icon-btn--dark ${editBoxes ? 'is-active' : ''}`}
            onClick={() => setEditBoxes((v) => !v)}
            title="Omogoči premikanje in spreminjanje velikosti okvirčkov besed"
          >
            <SquareDashedMousePointer size={15} />
            <span className="btn-label">Uredi okvirčke</span>
          </button>

          <button
            type="button"
            className={`icon-btn icon-btn--dark ${autoCenter ? 'is-active' : ''}`}
            onClick={() => setAutoCenter((v) => !v)}
            title="Samodejno centriraj sliko na označeno besedo v tekstu"
          >
            <Crosshair size={15} />
          </button>

          <div className="toolbar-sep toolbar-sep--dark" />

          <button
            type="button"
            className="icon-btn icon-btn--dark"
            onClick={handleZoomOut}
            title="Pomanjšaj"
          >
            <ZoomOut size={15} />
          </button>
          <span className="zoom-readout">
            {fitMode === 'width' ? 'Fit' : `${Math.round(zoom * 100)}%`}
          </span>
          <button
            type="button"
            className="icon-btn icon-btn--dark"
            onClick={handleZoomIn}
            title="Povečaj"
          >
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--dark"
            onClick={handleZoomFit}
            title="Prilagodi širini"
          >
            <Maximize2 size={14} />
          </button>
        </div>
      </div>

      {/* Banner when drawing a new box to link selected text */}
      {isDrawingNewBox && (
        <div className="draw-banner">
          <span>
            <Move size={14} /> Povleci okvirček na sliki, da povežeš označeno besedilo v urejevalniku
          </span>
          <button type="button" className="draw-banner__cancel" onClick={onCancelDrawNewBox}>
            Prekliči
          </button>
        </div>
      )}

      {/* Scrollable Stacked Manuscript Canvas */}
      <div
        ref={scrollContainerRef}
        className={`image-scroll-area ${isDrawingNewBox ? 'is-drawing' : ''}`}
        onWheel={handleWheel}
        onScroll={onScroll}
      >
        <div className="manuscript-stack">
          {pages.map((page) => {
            const words = wordsByPage[page.id] ?? page.words;
            const liveTexts = liveWordTextsByPage[page.id] ?? {};
            const renderHeight = Math.round(renderWidth * (page.height / Math.max(1, page.width)));

            return (
              <div
                key={page.id}
                ref={(el) => {
                  pageElRefs.current[page.id] = el;
                }}
                data-page-id={page.id}
                className="manuscript-page-block"
              >
                {pages.length > 1 && (
                  <div className="manuscript-page-label">
                    <span className="manuscript-page-label__num">Stran {page.pageNumber}</span>
                    <span className="manuscript-page-label__file">{page.sourceFile}</span>
                    <span className="manuscript-page-label__meta">{words.length} besed</span>
                  </div>
                )}

                <div
                  ref={(el) => {
                    stageRefs.current[page.id] = el;
                  }}
                  className="manuscript-stage"
                  style={{ width: renderWidth, height: renderHeight }}
                  onMouseDown={(e) => handleStageMouseDown(page.id, e)}
                >
                  <img
                    src={page.image}
                    alt={`Rokopis — ${page.sourceFile}`}
                    className="manuscript-img"
                    draggable={false}
                    loading={page.pageNumber <= 2 ? 'eager' : 'lazy'}
                  />

                  <div className="word-boxes-layer">
                    {words.map((w) => {
                      const isActive = w.id === activeWordId;
                      const isHovered = w.id === hoveredWordId;
                      const bbox =
                        previewBBox && previewBBox.wordId === w.id ? previewBBox.bbox : w.bbox;
                      const [bx, by, bw, bh] = bbox;
                      const liveText = liveTexts[w.id] ?? w.text;

                      const cls = [
                        'word-box',
                        overlayMode === 'all' ? 'word-box--visible' : '',
                        overlayMode === 'hover' ? 'word-box--hoverable' : '',
                        w.uncertain ? 'word-box--uncertain' : '',
                        w.inserted ? 'word-box--inserted' : '',
                        isHovered && !isActive ? 'word-box--hover' : '',
                        isActive ? 'word-box--active' : '',
                        editBoxes && isActive ? 'word-box--editable' : '',
                      ]
                        .filter(Boolean)
                        .join(' ');

                      const titleParts = [`${liveText} (str. ${page.pageNumber}, vr. ${w.line})`];
                      if (w.uncertain) titleParts.push('negotova beseda — preveri');
                      if (w.inserted) titleParts.push('vstavljena beseda');

                      return (
                        <div
                          key={w.id}
                          data-box-word-id={w.id}
                          className={cls}
                          style={{
                            left: `${bx * 100}%`,
                            top: `${by * 100}%`,
                            width: `${bw * 100}%`,
                            height: `${bh * 100}%`,
                          }}
                          title={titleParts.join(' · ')}
                          onMouseEnter={() => {
                            if (!drag) onHoverWord(w.id);
                          }}
                          onMouseLeave={() => {
                            if (!drag && hoveredWordId === w.id) onHoverWord(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (isDrawingNewBox) return;
                            onSelectWord(page.id, w.id);
                          }}
                          onMouseDown={(e) => {
                            if (isDrawingNewBox) return;
                            if (editBoxes && isActive && e.button === 0) {
                              e.stopPropagation();
                              e.preventDefault();
                              const { nx, ny } = getNormalizedCoords(page.id, e.clientX, e.clientY);
                              setDrag({
                                type: 'move',
                                pageId: page.id,
                                wordId: w.id,
                                startX: nx,
                                startY: ny,
                                orig: w.bbox,
                              });
                            }
                          }}
                        >
                          {isActive && (
                            <span
                              className={`word-box__label ${by < 0.06 ? 'word-box__label--below' : ''} ${w.uncertain ? 'word-box__label--uncertain' : ''}`}
                            >
                              {w.inserted && <span className="word-box__tag">↳</span>}
                              {w.uncertain && (
                                <span className="word-box__tag word-box__tag--warn">?</span>
                              )}
                              {liveText}
                            </span>
                          )}

                          {editBoxes && isActive && (
                            <>
                              {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                                <span
                                  key={corner}
                                  className={`word-box__handle word-box__handle--${corner}`}
                                  onMouseDown={(e) => {
                                    e.stopPropagation();
                                    e.preventDefault();
                                    const { nx, ny } = getNormalizedCoords(
                                      page.id,
                                      e.clientX,
                                      e.clientY
                                    );
                                    setDrag({
                                      type: 'resize',
                                      pageId: page.id,
                                      wordId: w.id,
                                      corner,
                                      startX: nx,
                                      startY: ny,
                                      orig: w.bbox,
                                    });
                                  }}
                                />
                              ))}
                            </>
                          )}
                        </div>
                      );
                    })}

                    {drag?.type === 'draw' && drag.pageId === page.id && (
                      <div
                        className="word-box word-box--drawing"
                        style={{
                          left: `${drag.current[0] * 100}%`,
                          top: `${drag.current[1] * 100}%`,
                          width: `${drag.current[2] * 100}%`,
                          height: `${drag.current[3] * 100}%`,
                        }}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Image Info Bar */}
      <div className="pane-footer pane-footer--dark">
        <div className="pane-footer__left">
          {activeWordInfo ? (
            <>
              <span
                className={`status-dot ${activeWordInfo.word.uncertain ? 'status-dot--red' : 'status-dot--amber'}`}
              />
              <span>
                Označeno na sliki: <strong>{activeWordInfo.liveText}</strong>{' '}
                <span className="muted-inline">
                  · str. {activeWordInfo.page.pageNumber}, vrstica {activeWordInfo.word.line}
                </span>
              </span>
            </>
          ) : (
            <span className="muted-inline">
              Pomikaj se po straneh ali klikni katero koli besedo na sliki / v tekstu
            </span>
          )}
        </div>
        {editBoxes && (
          <div className="pane-footer__right">
            <span className="edit-hint">
              <RotateCcw size={12} /> Povleci označen okvirček za premik ali robove za velikost
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
