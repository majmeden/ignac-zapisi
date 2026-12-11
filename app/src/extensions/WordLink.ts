import { Extension, Mark, mergeAttributes } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

export interface WordHighlightMeta {
  activeWordId?: string | null;
  hoveredWordId?: string | null;
  searchQuery?: string;
}

export interface WordHighlightState {
  activeWordId: string | null;
  hoveredWordId: string | null;
  searchQuery: string;
}

export const wordHighlightPluginKey = new PluginKey<WordHighlightState>('wordHighlight');

export const WordLink = Mark.create({
  name: 'wordLink',
  priority: 1000,
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      wordId: {
        default: null,
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-word-id'),
        renderHTML: (attrs) => {
          if (!attrs.wordId) return {};
          return { 'data-word-id': attrs.wordId };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-word-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ class: 'word-link' }, HTMLAttributes), 0];
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<WordHighlightState>({
        key: wordHighlightPluginKey,
        state: {
          init: () => ({ activeWordId: null, hoveredWordId: null, searchQuery: '' }),
          apply(tr, prev) {
            const meta = tr.getMeta(wordHighlightPluginKey) as WordHighlightMeta | undefined;
            if (!meta) return prev;
            return {
              activeWordId: meta.activeWordId !== undefined ? meta.activeWordId : prev.activeWordId,
              hoveredWordId: meta.hoveredWordId !== undefined ? meta.hoveredWordId : prev.hoveredWordId,
              searchQuery: meta.searchQuery !== undefined ? meta.searchQuery : prev.searchQuery,
            };
          },
        },
        props: {
          decorations(state) {
            const pluginState = wordHighlightPluginKey.getState(state);
            if (!pluginState) return DecorationSet.empty;

            const { activeWordId, hoveredWordId, searchQuery } = pluginState;
            const decorations: Decoration[] = [];
            const q = searchQuery.trim().toLowerCase();

            state.doc.descendants((node, pos) => {
              if (!node.isText || !node.text) return;

              const wl = node.marks.find((m) => m.type.name === 'wordLink');
              const wid = wl?.attrs?.wordId as string | undefined;

              if (wid && wid === activeWordId) {
                decorations.push(
                  Decoration.inline(pos, pos + node.nodeSize, {
                    class: 'word-link--active',
                  })
                );
              } else if (wid && wid === hoveredWordId) {
                decorations.push(
                  Decoration.inline(pos, pos + node.nodeSize, {
                    class: 'word-link--hover',
                  })
                );
              }

              if (q.length >= 2) {
                const lower = node.text.toLowerCase();
                let idx = lower.indexOf(q);
                while (idx !== -1) {
                  decorations.push(
                    Decoration.inline(pos + idx, pos + idx + q.length, {
                      class: 'word-search-match',
                    })
                  );
                  idx = lower.indexOf(q, idx + q.length);
                }
              }
            });

            return DecorationSet.create(state.doc, decorations);
          },
        },
      }),
    ];
  },
});

declare module '@tiptap/react' {
  interface Commands<ReturnType> {
    fontSize: {
      setFontSize: (fontSize: string) => ReturnType;
      unsetFontSize: () => ReturnType;
    };
  }
}

export const FontSize = Extension.create({
  name: 'fontSize',

  addOptions() {
    return {
      types: ['textStyle'],
    };
  },

  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => element.style.fontSize || null,
            renderHTML: (attributes) => {
              if (!attributes.fontSize) return {};
              return { style: `font-size: ${attributes.fontSize}` };
            },
          },
        },
      },
    ];
  },

  addCommands() {
    return {
      setFontSize:
        (fontSize: string) =>
        ({ chain }) =>
          chain().setMark('textStyle', { fontSize }).run(),
      unsetFontSize:
        () =>
        ({ chain }) =>
          chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});
