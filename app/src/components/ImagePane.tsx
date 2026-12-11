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
import type { BBox, OverlayMode, WordItem } from '../types';

interface ImagePaneProps {
  imageSrc: string;
  imageWidth: number;
  imageHeight: number;
  sourceFile: string;
  words: WordItem[];
  liveWordTexts: Record<string, string>;
  activeWordId: string | null;
  hoveredWordId: string | null;
  selectionSource: 'image' | 'editor' | null;
  isDrawingNewBox: boolean;
  onSelectWord: (wordId: string) => void;
  onHoverWord: (wordId: string | null) => void;
  onUpdateWordBBox: (wordId: string, bbox: BBox) => void;
  onFinishDrawNewBox: (bbox: BBox) => void;
  onCancelDrawNewBox: () => void;
}

type DragMode =
  | { type: 'move'; wordId: string; startX: number; startY: number; orig: BBox }
  | {
      type: 'resize';
      wordId: string;
      corner: 'nw' | 'ne' | 'sw' | 'se';
      startX: number;
      startY: number;
      orig: BBox;
    }
  | { type: 'draw'; startX: number; startY: number; current: BBox }
  | { type: 'pan'; startClientX: number; startClientY: number; scrollLeft: number; scrollTop: number };

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export const ImagePane: React.FC<ImagePaneProps> = ({
  imageSrc,
  imageWidth,
  imageHeight,
  sourceFile,
  words,
  liveWordTexts,
  activeWordId,
  hoveredWordId,
  selectionSource,
  isDrawingNewBox,
  onSelectWord,
  onHoverWord,
  onUpdateWordBBox,
  onFinishDrawNewBox,
  onCancelDrawNewBox,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [zoom, setZoom] = useState<number>(1);
  const [fitMode, setFitMode] = useState<'width' | 'manual'>('width');
  const [overlayMode, setOverlayMode] = useState<OverlayMode>('all');
  const [editBoxes, setEditBoxes] = useState<boolean>(false);
  const [autoCenter, setAutoCenter] = useState<boolean>(true);
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [drag, setDrag] = useState<DragMode | null>(null);
  const [previewBBox, setPreviewBBox] = useState<{ wordId: string; bbox: BBox } | null>(null);

  // Measure scroll viewport width so fit-to-width stays razor sharp on split-pane drag
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(Math.max(240, entry.contentRect.width - 40));
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const aspect = imageHeight / Math.max(1, imageWidth);
  const renderWidth = useMemo(() => {
    const base = containerWidth;
    return Math.round(fitMode === 'width' ? base : base * zoom);
  }, [containerWidth, fitMode, zoom]);
  const renderHeight = Math.round(renderWidth * aspect);

  // Auto-scroll manuscript smoothly to center the active word whenever triggered from the editor
  useEffect(() => {
    if (!activeWordId || !autoCenter) return;
    if (selectionSource !== 'editor') return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    const word = words.find((w) => w.id === activeWordId);
    if (!word) return;

    const [bx, by, bw, bh] = word.bbox;
    const wordCenterX = (bx + bw / 2) * renderWidth + 20;
    const wordCenterY = (by + bh / 2) * renderHeight + 20;

    const targetLeft = Math.max(0, wordCenterX - scroller.clientWidth / 2);
    const targetTop = Math.max(0, wordCenterY - scroller.clientHeight / 2);

    scroller.scrollTo({
      left: targetLeft,
      top: targetTop,
      behavior: 'smooth',
    });
  }, [activeWordId, selectionSource, autoCenter, words, renderWidth, renderHeight]);

  // Ctrl + wheel smooth zoom
  const handleWheel = useCallback((e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setFitMode('manual');
    setZoom((z) => clamp(Number((z + (e.deltaY < 0 ? 0.15 : -0.15)).toFixed(2)), 0.55, 3.2));
  }, []);

  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return { nx: 0, ny: 0 };
    const rect = stage.getBoundingClientRect();
    return {
      nx: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      ny: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
    };
  };

  // Global mouse move / up while dragging a box, drawing a box, or panning
  useEffect(() => {
    if (!drag) return;

    const onMove = (e: MouseEvent) => {
      if (drag.type === 'pan') {
        const scroller = scrollRef.current;
        if (!scroller) return;
        scroller.scrollLeft = drag.scrollLeft - (e.clientX - drag.startClientX);
        scroller.scrollTop = drag.scrollTop - (e.clientY - drag.startClientY);
        return;
      }

      const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);

      if (drag.type === 'move') {
        const dx = nx - drag.startX;
        const dy = ny - drag.startY;
        const [ox, oy, ow, oh] = drag.orig;
        const next: BBox = [
          clamp(ox + dx, 0, 1 - ow),
          clamp(oy + dy, 0, 1 - oh),
          ow,
          oh,
        ];
        setPreviewBBox({ wordId: drag.wordId, bbox: next });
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
        setPreviewBBox({ wordId: drag.wordId, bbox: next });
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
          onUpdateWordBBox(previewBBox.wordId, previewBBox.bbox);
        }
        setPreviewBBox(null);
      } else if (drag.type === 'draw') {
        const [, , w, h] = drag.current;
        if (w > 0.012 && h > 0.008) {
          onFinishDrawNewBox(drag.current);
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
  }, [drag, previewBBox, onUpdateWordBBox, onFinishDrawNewBox, onCancelDrawNewBox]);

  const handleStageMouseDown = (e: React.MouseEvent) => {
    if (isDrawingNewBox) {
      e.preventDefault();
      const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
      setDrag({ type: 'draw', startX: nx, startY: ny, current: [nx, ny, 0.001, 0.001] });
      return;
    }

    // Middle-click or drag on empty canvas pans when zoomed
    if (e.button === 1 || (e.button === 0 && e.target === stageRef.current)) {
      const scroller = scrollRef.current;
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

  const activeWord = useMemo(
    () => words.find((w) => w.id === activeWordId) ?? null,
    [words, activeWordId]
  );

  return (
    <section className="image-pane" aria-label="Slika rokopisa">
      {/* Top Floating Control Bar */}
      <div className="pane-toolbar pane-toolbar--dark">
        <div className="toolbar-group">
          <span className="pane-badge" title="Izvorna datoteka">
            {sourceFile}
          </span>
          <span className="pane-meta">{words.length} povezanih besed</span>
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
          <span className="zoom-readout">{fitMode === 'width' ? 'Fit' : `${Math.round(zoom * 100)}%`}</span>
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

      {/* Scrollable Manuscript Canvas */}
      <div
        ref={scrollRef}
        className={`image-scroll-area ${isDrawingNewBox ? 'is-drawing' : ''}`}
        onWheel={handleWheel}
      >
        <div
          ref={stageRef}
          className="manuscript-stage"
          style={{ width: renderWidth, height: renderHeight }}
          onMouseDown={handleStageMouseDown}
        >
          <img
            src={imageSrc}
            alt={`Rokopis — ${sourceFile}`}
            className="manuscript-img"
            draggable={false}
          />

          {/* Word Bounding Boxes Overlay */}
          <div className="word-boxes-layer">
            {words.map((w) => {
              const isActive = w.id === activeWordId;
              const isHovered = w.id === hoveredWordId;
              const bbox =
                previewBBox && previewBBox.wordId === w.id ? previewBBox.bbox : w.bbox;
              const [bx, by, bw, bh] = bbox;
              const liveText = liveWordTexts[w.id] ?? w.text;

              const cls = [
                'word-box',
                overlayMode === 'all' ? 'word-box--visible' : '',
                overlayMode === 'hover' ? 'word-box--hoverable' : '',
                isHovered && !isActive ? 'word-box--hover' : '',
                isActive ? 'word-box--active' : '',
                editBoxes && isActive ? 'word-box--editable' : '',
              ]
                .filter(Boolean)
                .join(' ');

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
                  title={`${liveText} (vrstica ${w.line})`}
                  onMouseEnter={() => {
                    if (!drag) onHoverWord(w.id);
                  }}
                  onMouseLeave={() => {
                    if (!drag && hoveredWordId === w.id) onHoverWord(null);
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (isDrawingNewBox) return;
                    onSelectWord(w.id);
                  }}
                  onMouseDown={(e) => {
                    if (isDrawingNewBox) return;
                    if (editBoxes && isActive && e.button === 0) {
                      e.stopPropagation();
                      e.preventDefault();
                      const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
                      setDrag({
                        type: 'move',
                        wordId: w.id,
                        startX: nx,
                        startY: ny,
                        orig: w.bbox,
                      });
                    }
                  }}
                >
                  {/* Floating word pill above active box */}
                  {isActive && (
                    <span
                      className={`word-box__label ${by < 0.06 ? 'word-box__label--below' : ''}`}
                    >
                      {liveText}
                    </span>
                  )}

                  {/* Corner resize handles in Edit Box mode */}
                  {editBoxes && isActive && (
                    <>
                      {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => (
                        <span
                          key={corner}
                          className={`word-box__handle word-box__handle--${corner}`}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            const { nx, ny } = getNormalizedCoords(e.clientX, e.clientY);
                            setDrag({
                              type: 'resize',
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

            {/* Live drawing box preview */}
            {drag?.type === 'draw' && (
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

      {/* Bottom Image Info Bar */}
      <div className="pane-footer pane-footer--dark">
        <div className="pane-footer__left">
          {activeWord ? (
            <>
              <span className="status-dot status-dot--amber" />
              <span>
                Označeno na sliki: <strong>{liveWordTexts[activeWord.id] ?? activeWord.text}</strong>{' '}
                <span className="muted-inline">· vrstica {activeWord.line}</span>
              </span>
            </>
          ) : (
            <span className="muted-inline">
              Klikni katero koli besedo na sliki ali v tekstu za sinhronizirano označevanje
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
