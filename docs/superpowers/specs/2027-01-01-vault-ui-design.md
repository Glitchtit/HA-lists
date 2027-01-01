# Vault: the new look of Lists

**Why.** The app works but looks assembled: system emoji as icons, browser-default controls, lines around everything, stacked toolbars, a detail pane that is a tall form. The owner wants it modern, vibrant, less janky, with custom graphics, and "much more simplistic and functional", like a dark Miro or Obsidian. They picked the "Vault" mockup on 2027-01-01.

**Goal.** The same features, the same data and the same shortcuts in a calmer, denser, consistent shell. No backend changes. Illustrated themes are an anti-goal: they were shown and rejected.

## Approaches
- **Illustrated themes** (textile prints, chilli heat map, winter scenes): distinctive, but decoration. Rejected.
- **Canvas** (Miro-like floating panels): friendly, but short lists leave much empty ground and it costs width inside Home Assistant.
- **Vault** (Obsidian-like flush panes): picked. Fits the most on screen and is closest to today's structure.

## Look
- Panes differ by tone, not lines: bg-0 ribbon, tab strip, status bar and board ground; bg-1 sidebars; bg-2 content and menus; bg-3 fields and hover.
- Colour only with a meaning: cobalt = selected or active, orange = AI and due today, one colour per kind (list, note, board, table), a hue per tag, colourful board cards.
- The app's own icon set (`components/ui/icons.js`). The emoji of a folder, list, note, board or table is data and stays saved, but shows as a drawn icon in the colour of its kind when `components/ui/entityIcon.js` has one for it; any other emoji shows as it is.
- Inter for everything, 13px on desktop, 15px and up with 44px targets on touch screens.
- Shadows only on what floats: menus, dialogs, tools on the board.

## Layout, left to right
1. **Ribbon** (44px): collapse the sidebar, New, AI chat, Today's note, More at the bottom.
2. **Sidebar**: search, Pinned and Recent, the folder tree in 28px rows with indent guides.
3. **Tab strip**, then one **view header**: folder / name, and the view's actions on the right. No other toolbars.
4. **Content**: tasks in aligned columns; notes in a readable measure; boards with labelled tools in the header, never over the cards.
5. **Right sidebar** with icon tabs: details (task, or outline and links of a note) and AI chat.
6. **Status bar**: counts, words, board zoom.

Phones keep today's flow: app bar, the tree as a drawer, details and chat as full screens.
