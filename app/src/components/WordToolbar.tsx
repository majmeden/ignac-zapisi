import React, { useState, useRef, useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import {
  AlertTriangle,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  FileText,
  Highlighter,
  Italic,
  Link2,
  List,
  ListOrdered,
  Palette,
  Printer,
  Quote,
  Redo2,
  Search,
  Strikethrough,
  Subscript,
  Superscript,
  Underline,
  Undo2,
  X,
} from 'lucide-react';

interface WordToolbarProps {
  editor: Editor | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  hasTextSelection: boolean;
  isDrawingNewBox: boolean;
  uncertainCount: number;
  onJumpUncertain: (dir: 1 | -1) => void;
  onStartLinkSelection: () => void;
  onExportCurrentDocx: () => void;
  onExportAllDocx: () => void;
  onExportAllTxt: () => void;
}

const FONT_FAMILIES = [
  { label: 'Source Serif', value: '"Source Serif 4", Georgia, serif' },
  { label: 'Georgia', value: 'Georgia, serif' },
  { label: 'Times New Roman', value: '"Times New Roman", Times, serif' },
  { label: 'Inter (Sans)', value: '"Inter", system-ui, sans-serif' },
  { label: 'Arial', value: 'Arial, sans-serif' },
  { label: 'Mono', value: '"JetBrains Mono", monospace' },
];

const FONT_SIZES = ['13px', '15px', '17px', '19px', '21px', '24px', '28px', '32px'];

const TEXT_COLORS = [
  '#1C1B18',
  '#4B5563',
  '#B91C1C',
  '#C2410C',
  '#15803D',
  '#1D4ED8',
  '#6D28D9',
  '#9D174D',
];

const HIGHLIGHT_COLORS = [
  { label: 'Brez', value: '' },
  { label: 'Rumena', value: '#FEF08A' },
  { label: 'Zelena', value: '#BBF7D0' },
  { label: 'Modra', value: '#BFDBFE' },
  { label: 'Roza', value: '#FBCFE8' },
  { label: 'Oranžna', value: '#FED7AA' },
];

export const WordToolbar: React.FC<WordToolbarProps> = ({
  editor,
  searchQuery,
  onSearchChange,
  hasTextSelection,
  isDrawingNewBox,
  uncertainCount,
  onJumpUncertain,
  onStartLinkSelection,
  onExportCurrentDocx,
  onExportAllDocx,
  onExportAllTxt,
}) => {
  const [openMenu, setOpenMenu] = useState<'color' | 'highlight' | 'export' | null>(null);
  const [showSearch, setShowSearch] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  if (!editor) return null;

  const currentHeading = editor.isActive('heading', { level: 1 })
    ? 'h1'
    : editor.isActive('heading', { level: 2 })
      ? 'h2'
      : editor.isActive('heading', { level: 3 })
        ? 'h3'
        : 'p';

  const currentFont =
    (editor.getAttributes('textStyle').fontFamily as string | undefined) ??
    FONT_FAMILIES[0].value;
  const currentSize =
    (editor.getAttributes('textStyle').fontSize as string | undefined) ?? '19px';

  return (
    <div className="word-ribbon" ref={menuWrapRef}>
      {/* Row 1: History, Styles, Font, Marks */}
      <div className="ribbon-row">
        <div className="toolbar-group">
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            title="Razveljavi (Ctrl+Z)"
          >
            <Undo2 size={15} />
          </button>
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            title="Ponovi (Ctrl+Y)"
          >
            <Redo2 size={15} />
          </button>
        </div>

        <div className="toolbar-sep" />

        {/* Block Style */}
        <select
          className="ribbon-select"
          aria-label="Slog odstavka"
          value={currentHeading}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'p') editor.chain().focus().setParagraph().run();
            if (v === 'h1') editor.chain().focus().toggleHeading({ level: 1 }).run();
            if (v === 'h2') editor.chain().focus().toggleHeading({ level: 2 }).run();
            if (v === 'h3') editor.chain().focus().toggleHeading({ level: 3 }).run();
          }}
        >
          <option value="p">Odstavek</option>
          <option value="h1">Naslov 1</option>
          <option value="h2">Naslov 2</option>
          <option value="h3">Naslov 3</option>
        </select>

        {/* Font Family */}
        <select
          className="ribbon-select ribbon-select--font"
          aria-label="Pisava"
          value={currentFont}
          onChange={(e) => editor.chain().focus().setFontFamily(e.target.value).run()}
        >
          {FONT_FAMILIES.map((f) => (
            <option key={f.label} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>

        {/* Font Size */}
        <select
          className="ribbon-select ribbon-select--size"
          aria-label="Velikost pisave"
          value={currentSize}
          onChange={(e) => editor.chain().focus().setFontSize(e.target.value).run()}
        >
          {FONT_SIZES.map((s) => (
            <option key={s} value={s}>
              {s.replace('px', '')}
            </option>
          ))}
        </select>

        <div className="toolbar-sep" />

        {/* Formatting Marks */}
        <div className="toolbar-group">
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('bold') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleBold().run()}
            title="Krepko (Ctrl+B)"
          >
            <Bold size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('italic') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title="Ležeče (Ctrl+I)"
          >
            <Italic size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('underline') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
            title="Podčrtano (Ctrl+U)"
          >
            <Underline size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('strike') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleStrike().run()}
            title="Prečrtano"
          >
            <Strikethrough size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('superscript') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleSuperscript().run()}
            title="Nadpisano"
          >
            <Superscript size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('subscript') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleSubscript().run()}
            title="Podpisano"
          >
            <Subscript size={15} />
          </button>
        </div>

        <div className="toolbar-sep" />

        {/* Text Color & Highlight */}
        <div className="toolbar-group popover-anchor">
          <button
            type="button"
            className={`ribbon-btn ${openMenu === 'color' ? 'is-active' : ''}`}
            onClick={() => setOpenMenu((m) => (m === 'color' ? null : 'color'))}
            title="Barva pisave"
          >
            <Palette size={15} />
          </button>
          {openMenu === 'color' && (
            <div className="color-popover">
              <div className="color-popover__title">Barva besedila</div>
              <div className="color-swatches">
                {TEXT_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="color-swatch"
                    style={{ backgroundColor: c }}
                    onClick={() => {
                      editor.chain().focus().setColor(c).run();
                      setOpenMenu(null);
                    }}
                    title={c}
                  />
                ))}
              </div>
              <button
                type="button"
                className="color-reset-btn"
                onClick={() => {
                  editor.chain().focus().unsetColor().run();
                  setOpenMenu(null);
                }}
              >
                Privzeta barva
              </button>
            </div>
          )}

          <button
            type="button"
            className={`ribbon-btn ${openMenu === 'highlight' || editor.isActive('highlight') ? 'is-active' : ''}`}
            onClick={() => setOpenMenu((m) => (m === 'highlight' ? null : 'highlight'))}
            title="Označi z markerjem"
          >
            <Highlighter size={15} />
          </button>
          {openMenu === 'highlight' && (
            <div className="color-popover color-popover--right">
              <div className="color-popover__title">Marker</div>
              <div className="color-swatches">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    className={`color-swatch ${!c.value ? 'color-swatch--none' : ''}`}
                    style={c.value ? { backgroundColor: c.value } : undefined}
                    onClick={() => {
                      if (!c.value) {
                        editor.chain().focus().unsetHighlight().run();
                      } else {
                        editor.chain().focus().setHighlight({ color: c.value }).run();
                      }
                      setOpenMenu(null);
                    }}
                    title={c.label}
                  >
                    {!c.value && <X size={12} />}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Alignment, Lists, Link to Image, Search, Export */}
      <div className="ribbon-row ribbon-row--secondary">
        <div className="toolbar-group">
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive({ textAlign: 'left' }) ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().setTextAlign('left').run()}
            title="Poravnaj levo"
          >
            <AlignLeft size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive({ textAlign: 'center' }) ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().setTextAlign('center').run()}
            title="Na sredino"
          >
            <AlignCenter size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive({ textAlign: 'right' }) ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().setTextAlign('right').run()}
            title="Poravnaj desno"
          >
            <AlignRight size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive({ textAlign: 'justify' }) ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().setTextAlign('justify').run()}
            title="Obojestransko"
          >
            <AlignJustify size={15} />
          </button>
        </div>

        <div className="toolbar-sep" />

        <div className="toolbar-group">
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('bulletList') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            title="Označen seznam"
          >
            <List size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('orderedList') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            title="Oštevilčen seznam"
          >
            <ListOrdered size={15} />
          </button>
          <button
            type="button"
            className={`ribbon-btn ${editor.isActive('blockquote') ? 'is-active' : ''}`}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            title="Citat"
          >
            <Quote size={15} />
          </button>
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}
            title="Počisti oblikovanje (ohrani besedilo)"
          >
            <Eraser size={15} />
          </button>
        </div>

        <div className="toolbar-sep" />

        <button
          type="button"
          className={`ribbon-pill-btn ${isDrawingNewBox ? 'is-active' : ''}`}
          disabled={!hasTextSelection && !isDrawingNewBox}
          onClick={onStartLinkSelection}
          title={
            hasTextSelection
              ? 'Nariši okvirček na sliki in poveži z izbranim besedilom'
              : 'Označi besedilo v urejevalniku za povezavo z novim okvirčkom na sliki'
          }
        >
          <Link2 size={14} />
          <span>Poveži s sliko</span>
        </button>

        {uncertainCount > 0 && (
          <div className="uncertain-nav" title="Skoči na naslednjo/prejšnjo negotovo besedo za pregled">
            <button
              type="button"
              className="uncertain-nav__step"
              onClick={() => onJumpUncertain(-1)}
              title="Prejšnja negotova beseda"
            >
              <ChevronLeft size={13} />
            </button>
            <button
              type="button"
              className="uncertain-nav__main"
              onClick={() => onJumpUncertain(1)}
            >
              <AlertTriangle size={13} />
              <span>{uncertainCount} negotovih</span>
            </button>
            <button
              type="button"
              className="uncertain-nav__step"
              onClick={() => onJumpUncertain(1)}
              title="Naslednja negotova beseda"
            >
              <ChevronRight size={13} />
            </button>
          </div>
        )}

        <div className="ribbon-spacer" />

        {/* Inline Search */}
        {showSearch ? (
          <div className="ribbon-search">
            <Search size={13} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Išči besedo..."
              autoFocus
            />
            <button
              type="button"
              className="ribbon-search__clear"
              onClick={() => {
                onSearchChange('');
                setShowSearch(false);
              }}
              title="Zapri iskanje"
            >
              <X size={13} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="ribbon-btn"
            onClick={() => setShowSearch(true)}
            title="Išči v besedilu"
          >
            <Search size={15} />
          </button>
        )}

        {/* Export Dropdown */}
        <div className="popover-anchor">
          <button
            type="button"
            className="ribbon-pill-btn ribbon-pill-btn--primary"
            onClick={() => setOpenMenu((m) => (m === 'export' ? null : 'export'))}
          >
            <Download size={14} />
            <span>Izvozi</span>
            <ChevronDown size={13} />
          </button>
          {openMenu === 'export' && (
            <div className="export-menu">
              <button
                type="button"
                className="export-menu__item"
                onClick={() => {
                  onExportCurrentDocx();
                  setOpenMenu(null);
                }}
              >
                <FileText size={15} />
                <div>
                  <strong>Word (.docx) — ta stran</strong>
                  <span>Ohrani oblikovanje in odstavke</span>
                </div>
              </button>
              <button
                type="button"
                className="export-menu__item"
                onClick={() => {
                  onExportAllDocx();
                  setOpenMenu(null);
                }}
              >
                <FileText size={15} />
                <div>
                  <strong>Word (.docx) — vseh 7 strani</strong>
                  <span>Celoten digitaliziran rokopis</span>
                </div>
              </button>
              <button
                type="button"
                className="export-menu__item"
                onClick={() => {
                  onExportAllTxt();
                  setOpenMenu(null);
                }}
              >
                <Download size={15} />
                <div>
                  <strong>Čisto besedilo (.txt)</strong>
                  <span>Vseh 7 strani v UTF-8</span>
                </div>
              </button>
              <div className="export-menu__divider" />
              <button
                type="button"
                className="export-menu__item"
                onClick={() => {
                  setOpenMenu(null);
                  window.print();
                }}
              >
                <Printer size={15} />
                <div>
                  <strong>Natisni dokument</strong>
                  <span>Tiskanje ali shranjevanje v PDF</span>
                </div>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
