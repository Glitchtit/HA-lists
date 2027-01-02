## 1.16.1

- Tables: negative numbers written with the Finnish minus sign, such as "−1,5" or "−1 234,50 €" copied from Lists itself or from another program, are now read as numbers, so SUM counts them and =A1+A2 works
- Tables: when an inserted or deleted row, or its undo or redo, does not reach the server, formulas in other tables no longer move anyway, and trying again moves them only once

## 1.16.0

- Boards on touch: hold a card or group for a moment to move it. It grows slightly when you can drag it. A quick swipe over a card now moves the board instead
- Boards on touch: the press and hold menu still opens if you keep holding, and closes again when you start dragging
- Boards on touch: a thumb resting on the header or a palm on the board no longer breaks pinching, which made one finger zoom and two fingers do nothing
- Boards on tablets: the position and zoom are now saved after pinching too

## 1.15.1

- Tables: double-clicking a cell while typing a formula no longer throws the formula away
- On Linux, closing a tab with the middle mouse button no longer pastes the selected text into the open table
- Tables: the arrow keys no longer put cell names in the middle of a formula when you go back to correct it
- Tables: a formula started in a cell can be continued in the bar above, and Escape then still brings back the old contents
- Tables: filling no longer overwrites what somebody else changed while you were dragging
- Tables: dragging outside a small table reaches its last row and column, and an added bracket can no longer make a cell too long to save

## 1.15.0

- Tables: point at cells while typing a formula. Click a cell, drag over several, or click a row or column header to put it in the formula. Pointing again replaces it, Shift extends it and Ctrl adds one more
- Tables: after typing = in a cell, the arrow keys point at cells too, and F4 fixes a reference with $. The cells a formula uses are coloured while you type it
- Tables: scrolling no longer closes the formula you are typing, and a missing bracket at the end is added for you
- Tables: drag the small square in the corner of the selection to fill cells with a mouse. Formulas follow along, and two or more evenly spaced plain numbers go on counting. Ctrl+D fills down
- Tables: drag over headers to select several rows or columns, and the grid scrolls when you drag past its edge. The status bar shows the sum, average and count of the selected numbers
- Tables: after typing text or a number in a cell, the arrow keys save it and move on, as in Excel. Press F2 or double-click to move inside the text instead
- Click a tab with the middle mouse button to close it

## 1.14.0

- A new look for the whole app: calm dark panes, one header per view, a narrow bar of icons at the far left, a compact folder tree, and a status bar at the bottom. All your data and keyboard shortcuts stay as they were
- The app has its own icons in place of emoji. About 130 common emoji you may have chosen for folders, lists, notes, boards and tables show as matching drawings too; your choice stays saved, and any other emoji shows as it is
- Lists show spiciness, estimate, due date, tags and assignee in columns. Completed items fold away under the open ones, and the folder tree shows how many items are open
- Tasks: priority can be set in the details, and tags show the colour you gave them
- The details and the AI chat share the right side as two tabs. Both sides of the window can be hidden
- Notes have a readable width. Outline, backlinks, links, aliases and tags are shown below each other, and #tags are coloured in the text
- Boards: cards are solid and colourful, and a selected card has its colours, Edit and Delete next to it. The tools are in the header and no longer cover cards, and links run between the nearest sides. Cards without a colour are now yellow, and text on cards is larger, so a card that sizes itself can be taller than before
- Menus work with the keyboard, and the browser's own question boxes are gone

## 1.13.0

- The AI chat can search the web again, through your own SearXNG server. Enter its address in the new `searxng_url` option, for example `http://192.168.1.10:8888`. SearXNG must allow the `json` format in its settings. Without an address the chat stays offline
- The AI sees the titles, addresses and excerpts SearXNG finds, not whole pages, and links its sources. Only the search words leave your network

## 1.12.0

- The AI chat now works across the whole app, not only with notes. Open it with ✨ AI chat in the side menu (on phones also with ✨ at the top) and ask about, add or change tasks, subtasks, lists, folders, boards, tables and notes
- The chat now runs on your own llama.cpp server instead of Claude, so what you write and what it reads stay in your network. Enter the server's address in the new `ai_chat_url` option, for example `http://192.168.1.10:8080`: the chat is off until you do. It uses the model the server has loaded
- The chat can no longer look things up on the web, and `ai_claude_api_key` is now only used when `ai_provider` is `claude`
- The chat knows what you have open, including the open task, who you are and what time it is, so "add this here", "my tasks" and "by Friday" work
- Every change the AI makes is listed with an Undo button. Changes to notes and table cells can be undone as long as the chat is kept, others for 24 hours (the last 300 changes)
- Asked to delete a list, board, table or folder, the AI archives it. Tasks, cards and links are deleted, and Undo brings them back

## 1.11.4

- Notes: editing one property no longer rewrites the others: zip 00100, version 1.10, an empty 'status:' and block lists stay as you wrote them
- Tables: in a copied folder, table formulas read the copied tables instead of the originals with the same names
- Tables: inserting or deleting rows or columns now also moves the formulas in other tables that point to them, such as `=Income!A4`, and a table's references to itself by its own name. Formulas pointing at deleted cells show #REF!. Undo and redo move them back and forth too; a formula that became #REF! stays #REF!

## 1.11.3

- Updating straight from 1.6 or older no longer stops Lists from starting

## 1.11.2

- Boards: the borders and corners of cards, groups and tables are much easier to grab for resizing, also when the board is zoomed out
- Boards: letting go of the mouse right after resizing a card or table no longer saves a slightly smaller or larger size than the one on screen

## 1.11.1

- Backups: Home Assistant now stops Lists briefly while it backs it up and starts it again afterwards, so the database in a backup is always complete.

## 1.11.0

- Tables: formulas can use cells and ranges from other tables, such as `='Guest List'!E4*40+100` or `=SUM(Budget!C4:C27)`. Put quotes around names with spaces or special characters. The result follows the other table live, also when someone else changes it
- Tables: other tables are found by name (upper and lower case are the same). After a table is renamed or deleted, formulas that use its old name show #REF!. If two tables have the same name, the oldest one is used
- Tables: inserting or deleting rows or columns in a table does not adjust formulas in other tables that point to it, so check those afterwards
- Tables: format cells with 🎨 above the table or from the right-click menu: bold (Ctrl+B), italic (Ctrl+I), alignment, text colour, background, and numbers as euros, percent or with a fixed number of decimals. Formats follow their cells when rows and columns are inserted, and come along with cut, copy and paste. New rows and columns look like the one before them

## 1.10.0

- Ctrl+Z undoes and Ctrl+Shift+Z or Ctrl+Y redoes what you did, on every screen: deleted, moved, edited, ticked, added or duplicated folders, lists, tasks, subtasks, tags, notes, boards, cards, links and tables. Text fields, the note editor and table cells keep their own undo
- After a delete a message with an Undo button is shown, also on phones
- Undoing the delete of something that was open opens it again
- Undo never overwrites what somebody else changed later: it tells you instead
- Boards: Ctrl+A selects everything, Ctrl+C, Ctrl+X and Ctrl+V copy, cut and paste cards with their links and groups, also to another board, and Ctrl+D duplicates the selection
- Boards: the arrow keys move the selection (further with Shift), Esc clears it, and Shift+click adds a card to it
- Boards: duplicating a group also duplicates its cards
- Boards: C adds the new card at the mouse cursor instead of in the middle
- Pictures and files of deleted cards and boards are kept while the delete can still be undone (24 hours, the last 300 changes), then removed

## 1.9.0

- Changes by other people now show up at once on every screen, instead of after a few seconds
- Boards: cards and groups that someone else drags or resizes move live on your screen
- Boards: you see the pointers of others on the same board, with their names, and who else has the board open
- Boards: lock a card or group from its menu (right-click, or press and hold). A locked one shows 🔒 and can't be moved, resized or deleted until you unlock it
- Boards: with several cards selected, Lock and Unlock change all of them

## 1.8.0

- Boards: groups can lie inside larger groups and move along with everything in them
- Boards: groups have connection points, so they can be linked like cards
- Phones: the side menu is now a panel you open with ☰, so what you have open gets the whole screen. The bar on top shows its name and a search button.
- Touch: press and hold opens the same menus as a right-click, on folders, lists, notes, items, subtasks, tags, cards and table headers. The ⋯ buttons are always visible.
- Touch: submenus open in place with a way back, and menus stay inside the screen.
- Phones: task details, the note side pane and the dialogs use the full width and scroll inside. A new Outline button opens the note side pane.
- Touch: larger buttons, checkboxes and menu rows, and text fields large enough that iPhones should not zoom in when you type.
- Phones: long item titles wrap instead of being cut off.
- Boards on touch: pinch to zoom also on top of cards, larger handles, a compact toolbar and Edit text in the card menu. Tap a card first, then drag from its dot to link it.
- Boards on phones: a board opens fitted to the screen and leaves the saved position alone, and new cards appear in the middle of the screen.
- Tables on touch: tap to select, tap again to edit, swipe to scroll, and a ⋯ button for the row and column menu.
- Phones: the note graph is shown at a readable size and can be scrolled.

## 1.7.2

- Boards: dragging a group takes along every card lying in it, also cards that were created, pasted or left there and never became part of the group
- Boards: a selected group no longer covers its cards
- Boards: "Remove from group" puts the card next to the group

## 1.7.1

- Boards can be zoomed out much further, to 10% instead of 50%
- Clicking the small map on a board centers the view there

## 1.7.0

- New: tables that work like a small spreadsheet, next to lists, notes and boards in the sidebar (🧮). Type in cells, move with the arrow keys, Tab and Enter, copy and paste to and from Excel or Google Sheets, insert and delete rows and columns, drag column borders, and undo with Ctrl+Z
- Tables calculate formulas such as =SUM(B2:B9) and =B2*1,24. Functions: SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, ROUND, ABS, IF, IFERROR, AND, OR, NOT, CONCAT, SUMIF and COUNTIF
- A table can also be a card on a board (Add table), and its cells can be edited right there. It is the same table in both places
- Lists, items, notes, boards, tables and the sidebar update by themselves within a few seconds when someone else changes them
- Several people can write in the same note at once. Changes in different places are merged, and if two people change the same spot both versions are kept. Notes now save while you type
- When two people edit a table at the same time, both edits are kept
- Search finds lists, tasks and text in tables too, and picking a task opens it in its list. Things in archived folders are left out
- The sidebar is easier to read: a search field and one New button at the top, the other tools by name under More, and each folder's contents indented below it. Point at a folder or an item for its + and ⋯ buttons
- A duplicated list, note or board card on a board no longer shows as deleted until the board is reloaded
- Clicking an open menu in the board toolbar, such as Add list or Templates, closes it again, and so does clicking the canvas
- Boards ask before deleting cards with text, images or files. A move, delete or new link that could not be saved shows a message, and the board goes back to what is saved
- Boards: dragging several cards into a group takes all of them, image and file cards can be duplicated, and right-click menus close on a canvas click or Esc
- Text typed in a task is no longer lost when a save, estimate or rewrite finishes meanwhile, or when you switch tasks. Text that could not be saved is kept and tried again
- A due date can be typed on the keyboard; a half-typed date no longer clears it
- AI breakdown stays with its own task when you open another one
- Deleting a list, note, board, table or task closes its view and tab. Before, typing in a deleted note's tab could end up in another note
- Failed actions show an error, and the error message can be closed
- Renaming a note updates all links to it, also when an archived note has the same title, and leaves code examples alone. Links through an alias count as backlinks
- Tags can start with letters such as ä and ö, "#12" is no longer a tag, and renaming a tag leaves link addresses and code alone
- Note properties can have names such as "määrä" or "due date" and values such as "Call: mom" without locking the panel
- Opening an archived daily note brings it back from the archive, and an empty title goes back to the old one
- Undoing Claude's changes continues past one that can't be undone, and AI answers with a code block no longer fail
- A duplicated folder's boards show the copied lists, notes, tables and boards instead of the originals
- Lists in an archived folder no longer count as open or overdue in Home Assistant
- An empty value sent to the API can no longer break a whole list, and entries already damaged that way are repaired on start
- F2, Del and Ctrl+D work on the sidebar, Ctrl+F searches in a note from every mode, and Esc closes all dialogs except Compile with text in it
- Installs on 64-bit ARM, such as a Raspberry Pi. The 32-bit systems armhf, armv7 and i386, which Home Assistant has deprecated, are no longer offered
- Integration 0.9.28 (update this add-on first): "Clear completed" no longer stops at a task that is already gone, undoing a new list by voice is refused when it holds older tasks, voice leaves out archived lists, a deleted or archived list becomes unavailable, and a task due at midnight is on one day in the calendar

## 1.6.5

- Board cards no longer show a pin emoji in front of the title
- A board card's title is optional: clear it and the header disappears. Select the card to add a title or change its colour
- New cards, and cards from a template without a title, start without one instead of "New card" or the template's name
- Titles on yellow and other light cards are readable against the dark header

## 1.6.4

- Clicking a note property and clicking away no longer changes it; a value such as '00100' or 'true' stays as it was
- The properties panel is read-only, with a pointer to Source, for notes whose properties it can't write back unchanged, such as nested values or comments
- A note property with quotes or backslashes, such as He said "hi" or C:\temp, reads back as written instead of gaining a backslash on every save

## 1.6.3

- Moving an item to another list and marking it completed in one change works again; since 1.6.2 it failed with an error and changed nothing
- The Gemini and Claude API keys are hidden on the add-on's Configuration tab, like a password

## 1.6.2

- A file downloaded from a board keeps its own name, such as "Invoice March.pdf", instead of a random code
- A note exported as .md keeps its properties at the top, so Obsidian and other apps read them again
- An item marked completed through the API or an automation stays in Home Assistant's to-do list, and reopening it clears who completed it

## 1.6.1

- A [[link]] to a note's name opens the current note, not an older deleted one with the same name
- Claude's note search finds the notes even when many board cards contain the same word
- Messages sent to the chat, Undo and deletes appear in the add-on log again; only the background refreshes are left out
- When a chat message is too long, the error says why instead of "Request failed with status code 422"
- Claude also lists notes that sit in an archived folder, under that folder, instead of under (no folder)
- Maths in notes is rendered with an updated HTML parser (parse5 8.1.1) that fixes a published denial-of-service flaw

## 1.6.0

- Notes have an AI chat in place of the Summarize, Continue, Rewrite, Extract tasks and Outline buttons. Tell Claude what you want: it can find, read, write, rename, move and delete notes, and look things up on the web
- The chat knows which note is open and which text is selected, and lists every change it made, each with an Undo button. Deleted notes are archived
- The chat always uses Claude and needs `ai_claude_api_key`, whatever `ai_provider` is set to

## 1.5.0

- Notes can be edited in the preview, now called View. Click a table cell to fill it in: Enter saves, Tab saves and moves to the next cell, Escape cancels
- In View, click any other text to edit its markdown (Ctrl+Enter or clicking elsewhere saves), or click below the note to add more
- Note changes are saved one at a time, so quick edits can't overwrite each other

## 1.4.33

- Links in notes and on board cards are blue and underlined. Before, they looked like plain text
- Text on light board cards, such as yellow ones, is dark and readable. Before, it was nearly white

## 1.4.32

- Search no longer finds cards on archived boards, just as it already skips archived notes and boards
- Duplicating a list leaves out its archived items, and duplicating a folder leaves out its archived lists
- Note links match names with Ä, Ö and Å regardless of case, so [[äidin synttärit]] finds the note 'Äidin synttärit'
- Renaming a tag changes only the tags in a note's frontmatter: other fields such as the title keep the word, and a longer tag such as work-log stays as it is when you rename work
- Renaming a note also updates [[links]] to it on board cards
- Integration 0.9.27: renaming a list in the app renames its Home Assistant to-do list right away, without a restart
- Integration 0.9.27: when the add-on refuses a voice request, Assist reads out the reason instead of a Python list

## 1.4.31

- Integration 0.9.26: "Clear completed" in Home Assistant archives the ticked items instead of deleting them from Lists. Update the add-on too: it shows archived items like completed ones, hidden until you turn on Show completed, and ticking one reopens it
- Integration 0.9.26: "Reopen Milk" by voice reopens the Milk ticked off most recently, and Break down picks the open item, instead of saying "be more specific" when an older completed item has the same title
- The add-on no longer asks Home Assistant for access to the shared folder (/share); it never used it

## 1.4.30

- Integration 0.9.25: Home Assistant fetches only open items and those completed in the last 7 days each minute, not every item ever made, so it stays fast as your lists grow. Update the add-on too, or completed items are still all fetched

## 1.4.29

- Integration 0.9.24: a list made in the app or by voice gets its Home Assistant to-do list right away, and a newly active person their to-do list and sensor. Before, they appeared only after restarting Home Assistant
- Integration 0.9.24: an item ticked off in Home Assistant stays in its to-do list under Completed for 7 days and can be unticked there. Before, it vanished. Open and overdue counts still count open items only
- Integration 0.9.24: Brain dump answers with only the items it added. Before, it listed the whole list, completed and archived items included
- Integration 0.9.24: the Break down action's description says it returns the subtasks' titles, which is what it does

## 1.4.28

- Tags typed as '#errand', or containing '#', '?' or '/', are now saved as typed; a failed tag change shows an error instead of doing nothing
- Integration 0.9.23: Break down and Brain dump with a mistyped list or item name say which lists or items exist, instead of "Unknown error"

## 1.4.27

- Moving an item to another list puts it at the end of that list. Before, it landed at the top or in the middle
- Copying a folder keeps its folder note. Before, the copy had none
- After copying a folder, renaming a note in the copy no longer changes the links in your original notes
- A mistyped timezone in the add-on options (such as Europe/helsinki) is ignored with a warning in the log, and Home Assistant's timezone is used. Before, Lists quietly switched to UTC and due dates were 2-3 hours off
- Integration 0.9.22: open and overdue counts, person to-dos, the calendar and voice leave out items of archived lists

## 1.4.26

- Items and subtasks you add by hand, in Home Assistant or by voice go to the end of the list. Before, they jumped above everything added by AI, Break down or Duplicate
- Board attachments of 10-25 MB upload. Before, they failed with "Request failed with status code 413"
- Duplicating a folder also copies its notes and boards. Before, only its lists were copied
- A board attachment that isn't a picture downloads instead of opening as a page in Home Assistant
- The add-on's timezone setting takes effect. Before, Home Assistant's timezone was always used

## 1.4.25

- Search leaves out archived notes and boards. Before, a note or board still turned up in search after you archived it

## 1.4.24

- Re-running Break down keeps steps you ticked off or renamed; an empty AI answer no longer wipes the steps
- Due dates are always saved as a date or a local time. Before, a time sent from Home Assistant in UTC showed 2-3 hours off, and text like "tomorrow" was saved and the item dropped out of the calendar; now it is refused. A due date without a time shows in the item's Due field instead of an empty field
- Integration 0.9.20: a Lists add-on error marks the entities unavailable instead of showing 0 open and empty to-do lists. The add_item service's due_at example is local time

## 1.4.23

- The What's new popup appears again after an update. Before, the installed add-on never showed it
- Integration 0.9.19: ticking, editing, deleting or adding a Lists item in Home Assistant says why it failed when Lists can't be reached or refuses the change. Before, Home Assistant showed only "Unknown error"

## 1.4.22

- Archived folders, lists, notes and boards can be found and unarchived again: the 🗄️ button at the top of the sidebar shows them, dimmed, and their menu has Unarchive. Before, archiving hid them for good, along with everything inside an archived folder
- Clearing a board card's colour or a link's label no longer breaks the board. Before, the board showed "Request failed with status code 500" from then on; boards already stuck like that open again after this update
- Clicking a link in a note's Outgoing side pane opens that note again
- Renaming a note or a tag is no longer undone by the next save of the open note
- Summarize, Continue and Outline keep the text you type while they run
- The brain-dump Compile dialog can be used again after the AI job fails, and the text you typed is kept
- Board changes that fail (a card edit, a new card, an upload that is too large, a link label) show an error instead of failing silently, and a failed card edit puts the card back as it was saved
- The /today snippet in notes inserts today's date after midnight too, no longer yesterday's

## 1.4.21

- Duplicating a board keeps each card's size setting: cards that grow with their text still do in the copy. Before, every copied card got a fixed height
- Updated mermaid, dompurify, axios and a few other frontend packages that had published security advisories

## 1.4.20

- Ticking a checkbox in a note or a board card saves the tick, and ticked items show as ticked when you open the note again. Before, a tick only changed the screen and was lost. Checkboxes inside an embedded note can't be ticked

## 1.4.19

- Family members stay in the "Assign to" menu, and their to-do lists and open-items sensors stay in Home Assistant, when Lists can't reach Home Assistant while it refreshes them. Before, a failed refresh (for example during a Home Assistant restart) marked everyone inactive until the next refresh worked

## 1.4.18

- A second brain dump into the same list, sent while the first is still being compiled, gets its own items. Before, it joined the running one and its text was never compiled. Sending the same text twice still runs once

## 1.4.17

- Integration 0.9.9: the Lists Overdue count and the Lists calendar read due times in Home Assistant's time zone, as the to-do lists already do. An item due at 18:00 is overdue from 18:00 (it was 20:00, 21:00 in summer), and an item due on a date with no time is overdue from the next day and shows as an all-day event instead of a 02:00 appointment

## 1.4.16

- Claude works as the AI provider. The add-on did not ship the Claude library, so every AI feature waited about 14 seconds and then failed
- Two items can be broken down at the same time and each gets its own subtasks. Before, the second request quietly joined the first one and its item got nothing. Asking twice for the same item still runs once
- A brain dump compiled into a list with a single item lands after that item; the first new item used to share its position
- A breakdown step that is not plain text is skipped instead of being saved as a subtask named `{'title': …}` or `None`
- A wrong model name, a rejected API key or a missing key fails right away with the provider's own message instead of after four tries. Rate limits, timeouts, connection problems and server errors are still retried
- Default models are now `gemini-3.6-flash` and `claude-haiku-5-5`. A model name already saved in the add-on configuration stays as it is; change it there if it names an older model

## 1.4.15

- AI features work with newer Claude models (5.x), which think before answering: the answer text is read past the thinking block, and there is more output room so thinking doesn't cut the answer short

## 1.4.14

- Integration 0.9.6: changes made from a Home Assistant to-do list show up right away instead of up to 10 seconds later, and a just-added item can be removed immediately

## 1.4.13

- Integration 0.9.5: the Lists to-do lists in Home Assistant are editable. Check items off, rename them, change notes and due dates, delete them, and add new items to a list's to-do
- Integration 0.9.5: setup finds the add-on by itself again; the fallback address was misspelled (`a0a9ed235-ha-lists`) and discovery asked the Supervisor for the wrong add-on name

## 1.4.12

- New icon and logo in the add-on store, part of one matching set across all GlitchyRee apps
- Integration 0.9.3: its own icon and logo on the Integrations page (Home Assistant 2026.3 or newer)

## 1.4.11

- The Gemini API key is sent in a request header instead of the URL, so a failed AI call no longer writes the key into the add-on log

## 1.4.10

- Integration 0.9.2: no more "Could not register panel" warning at Home Assistant startup. The integration no longer tries to add a sidebar panel of its own; the add-on's own "Lists" sidebar entry is the UI

## 1.4.9

- Integration 0.9.1: no more "Detected blocking call to load_verify_locations" warnings at Home Assistant startup. HTTP clients now reuse Home Assistant's pre-built SSL context instead of loading the certificate bundle inside the event loop

## 1.4.8

- **Custom icons** — the "Change icon" submenu (folders, lists, notes, boards) now ends with a **Custom…** entry that prompts for any emoji or symbol, so you're no longer limited to the preset palette

## 1.4.7

- **Fix stranded context-menu submenus** — opening a submenu (e.g. "Move to folder") and then sliding the cursor to another submenu item ("Change icon") left the first submenu floating behind the second. Each menu now tracks a single open submenu, so hovering a sibling row switches submenus (and hovering a plain row or dragging off the menu closes it) instead of stacking them

## 1.4.6

- **Sidebar: collapsible folders** — clicking a folder row now collapses/expands it, hiding or showing its lists, notes, and boards. A ▾/▸ chevron shows the state, and which folders are collapsed is remembered across reloads (localStorage). The folder-note link, rename, context menu, and the new-list/note/board buttons still work (adding an item auto-expands a collapsed folder)

## 1.4.5

- **Board: edge snapping while resizing** — the alignment guides that appear when dragging a card now also kick in while *resizing* one. As a card's dragged edge nears another card's edge or center, it snaps flush and shows the orange guide line, so cards line up cleanly when sized to match a neighbour. The final (snapped) size is what gets saved — group containers remain excluded as snap targets

## 1.4.4

- **Board: fix grey box around groups** — group nodes reuse ReactFlow's reserved `group` type, which ships a default grey border + tinted background + padding that showed as a square grey frame outside the group's own dashed border. Neutralised that built-in wrapper styling so only the group's intended border and selection ring render

## 1.4.3

- **Board: fullscreen image viewer** — double-clicking an image node now opens a Google-Photos-style lightbox: the image is centered large on a dimmed, blurred backdrop with its caption underneath. Close with the ✕ button, Escape, or by clicking the backdrop. The viewer is portaled to the page body so it covers the whole screen instead of being trapped (and scaled) inside the zoomable board canvas, which is why the previous inline version never showed full-size

## 1.4.2

- **Board: resizable cards** — cards now show resize handles when selected (drag any edge or corner). Cards still auto-grow with their text by default, but once you resize one it locks to that size and stops auto-extending — the body scrolls inside instead. Backed by a new `auto_height` flag on board nodes (defaults on; flips off on first resize) so existing cards keep auto-sizing until you resize them

## 1.4.1

- **Board: snap-align cards while dragging** — dragging a card near another node now snaps it into alignment when an edge or center comes within ~6px, and a thin International Orange guide line shows where they line up (Figma/Miro feel). Snapping covers left/right/top/bottom edges plus horizontal and vertical centers; group containers are excluded as targets so cards inside a group don't magnet to its inner edges. The guide clears on drop and the snapped position persists through the existing autosave

## 1.4.0

- **Agent service layer** — the Lists integration now exposes Home Assistant services so a voice/LLM agent can drive the add-on: `ha_lists.create_list`, `ha_lists.add_item` (resolves the list by name), `ha_lists.breakdown_item` and `ha_lists.compile_braindump` (run the async AI jobs and return the resulting subtasks/items), and `ha_lists.find_lists` (name→id lookup). The three read/AI services return structured responses; breakdown/compile poll the AI job to completion (bounded ~45 s, returning a timeout marker otherwise)

## 1.3.10

- Drop the "📋 Lists" title from the sidebar header — the addon panel and Home Assistant sidebar already label the app, so the in-app title was redundant and crowded out the action buttons (📅 Today, 🎲, 📋 templates, 💼, 🎨, 📊, 🗓️, 🕸️) on narrow widths

## 1.3.9

- **Daily-notes calendar** — Obsidian Calendar plugin equivalent. New 🗓️ button in the sidebar header opens a month-grid; cells with existing daily notes are tinted cobalt with a dot marker, today is ringed in International Orange. Click any day to open (or auto-create) that day's note via the existing `/api/notes/daily` endpoint. ‹ › arrows page through months. Backed by new `GET /api/notes/daily/calendar?year=…&month=…`

## 1.3.8

- **Dataview queries (minimal)** — fenced `dataview` code blocks now render as a live note list, à la the Obsidian Dataview plugin. Supported one-liner directives: `tag: foo`, `folder_id: 3` (or `null` for Unfiled), `limit: 20`, `sort: title|updated|created`. Each result is clickable and jumps to the note. Backend: new `POST /api/notes/query` does the filtering server-side with FTS-friendly indexes; unknown lines render a non-fatal warning so you can iterate on the query without crashing the preview

## 1.3.7

- **Heading folding in source editor** — wired CodeMirror's `foldGutter` + `foldKeymap` so the editor now shows a fold gutter on the left. Click the chevron next to any heading (or fenced code block) to collapse the section underneath. `Ctrl+Shift+[` and `Ctrl+Shift+]` collapse / expand the current section. Helpful for long notes with deep outlines

## 1.3.6

- **Tag rename (bulk)** — Obsidian's "Rename tag" command. Hover any row in the Tags pane and click ✏️ to rename it; backend rewrites every inline `#oldtag` and every frontmatter `tags:` entry (flow or block-list form) across all non-archived notes in one transaction. Fenced code blocks are left alone so `#old` inside `\`\`\`` survives. New tag is validated (letters, digits, `_`, `-`, `/`); `note_links` resync runs automatically so the pane refreshes immediately

## 1.3.5

- **Embed heading section** — `![[Note#Heading]]` now embeds only that section instead of the whole note. The embed extracts from the matching heading until the next heading at the same or lower depth; non-matching anchors render a "Heading not found" warning so typos are obvious. Builds on the wikilink-heading syntax added in 1.3.3

## 1.3.4

- **Smart wikilink rename** — Obsidian's "Update links on rename" behaviour. Renaming a note now rewrites every `[[Old Title]]`, `![[Old Title]]`, `[[Old Title|alias]]`, and `[[Old Title#Heading]]` reference across every other note in one transaction. Case-insensitive matching, alias / heading anchor preserved. note_links rows for affected notes are re-synced so backlinks panel updates without restart

## 1.3.3

- **Wikilink headings** — Obsidian's `[[Note#Heading]]` syntax. Wikilinks may now include a `#Heading` suffix; clicking such a link opens the target note **and** smooth-scrolls to that heading via the existing `data-heading-slug` attributes the preview already emits. Backlinks resolve to the note as a whole (anchor stripped server-side), so backlink/unlinked-mention tracking stays clean. Works for Ctrl+click background-tab opens too

## 1.3.2

- **Vault statistics** — Obsidian's Stats panel equivalent. Click 📊 in the sidebar header to see total notes (active vs archived), folders, lists, boards, distinct tags, wikilinks, aliases, words, and characters across the whole vault. Served by new `GET /api/notes/vault_stats`; word count strips fenced code blocks for a fairer number

## 1.3.1

- **Slash commands** — type `/` at the start of a new line to open a quick-insert menu, just like Notion / Obsidian's Slash Commander. Choose from H1/H2/H3, bullet/numbered/checklist lists, quote, divider, code block, callout, table, wikilink, embed, today's date, current time. Filter as you type; ArrowUp/Down to navigate, Enter or Tab to insert, Esc to dismiss. Trigger only fires at column 0 so `/` mid-word doesn't disturb URLs or paths

## 1.3.0

- **Open wikilink in background tab** — Ctrl/Cmd-click any `[[wikilink]]` in the preview to open the target in a new tab *without* navigating away from your current note. Mirrors Obsidian's "Open in new tab" gesture. Toast confirms the new tab opens; existing pin/cap behaviour applies

## 1.2.9

- **Tag autocomplete** — typing `#` followed by a letter in the editor pops a floating tag picker, same UX as the wikilink one. Filtered by substring against every tag your notes already use (with counts); picking inserts `#tag ` at the cursor. Trigger only fires at line start or after whitespace, so existing hashes in words / URLs are left alone

## 1.2.8

- **Wikilink autocomplete** — typing `[[` in the editor pops a floating note-title picker beneath the cursor, just like Obsidian. Filter as you type; ArrowUp/Down to navigate, Enter or Tab to insert `[[Title]]` and close the brackets, Esc to dismiss. Notes are cached for 5 seconds to keep keystrokes snappy; cache invalidates when you switch notes or rename one. Trigger only fires inside a `[[…` that hasn't been closed, so existing wikilinks aren't disturbed

## 1.2.7

- **Custom CSS snippets** — Obsidian's appearance-snippets feature. Click 🎨 in the sidebar header to paste arbitrary CSS that gets injected into a single `<style id="lists-custom-css">` tag in `<head>`. Persists per-browser in `localStorage` (`lists_custom_css`); applied automatically on every load. Use the existing CSS variables and class hooks like `.note-preview`, `.wikilink`, `var(--brand-orange)` to restyle the app without touching code

## 1.2.6

- **Extract selection to new note** — Obsidian's note-refactoring command. Select any text in the editor (source or split mode), click ✂️ Extract in the toolbar, name the new note (the first non-heading line is suggested), and: a fresh note is created in the same folder, your selection becomes its body, and the selection in the original note is replaced with a `[[wikilink]]` to the new one. Toast confirms the extraction; sidebar refreshes so the new note shows up immediately

## 1.2.5

- **Workspaces** — Obsidian's saved-layout feature. Click 💼 in the sidebar header to open the workspaces modal: name your current tab strip + active tab and Save; click any saved entry to restore those tabs (including pin state) and re-activate the entity that was focused. Stored per-browser in `localStorage` (`lists_workspaces`); saving the same name overwrites. Useful for "work mode" vs "writing mode" presets

## 1.2.4

- **Pinned tabs** — right-click a tab to pin (or unpin) it. Pinned tabs render with a 📌 prefix in International Orange, sort to the front of the tab strip, and survive the 12-tab cap when older unpinned tabs would otherwise auto-drop. Mirrors Obsidian's pinned-tab behaviour for "keep this file open while I navigate around"

## 1.2.3

- **Editable Properties panel** — the YAML frontmatter Properties box above the rendered body is now an inline editor. Click any value to change it, ✕ to remove a key, `+` (or the empty-state button) to add a new property. Values are parsed lightly: `[a, b, c]` becomes a list, `true/false/null/123` get their typed forms, otherwise it's a string. Round-tripped into the note body via a small YAML serializer — your existing block-list `tags:` will normalise to flow form `[a, b]` on next edit

## 1.2.2

- **Find in note (Ctrl+F)** — wired up CodeMirror's official `@codemirror/search` extension, so the editor now exposes a full-featured search panel with case-sensitivity, whole-word, regex, replace, and prev/next navigation. Ctrl+F from preview mode auto-switches the editor to Split so the search panel is visible. Selection-match highlighting is on by default

## 1.2.1

- **Keyboard shortcuts cheat-sheet** — press `?` anywhere outside an input to open a modal listing every keybinding the app knows about, grouped by Navigation / Editing / Boards. Mirrors Obsidian's hotkeys help overlay. Press `Esc` (or click outside) to dismiss

## 1.2.0

- **Tabs** — multiple lists / notes / boards stay open across the top of the workspace, just like Obsidian's tabs. Opening any entity adds it to the tab strip (capped at 12, oldest dropped); the active tab is highlighted in cobalt and shows the entity icon + title. Click a tab to switch, click ✕ to close — closing the active tab falls back to the previous one. Tabs for archived/deleted entities render dimmed so you can still close them

## 1.1.9

- **Export note to `.md`** — new ⬇️ .md button in the note toolbar downloads the current note as a UTF-8 markdown file. Filename is the sanitised note title (no path separators or wildcards, capped at 120 chars). Body gets an H1 prepended if the title isn't already the first heading, so the export round-trips nicely to other markdown apps

## 1.1.8

- **Outgoing links pane** — symmetric counterpart to backlinks. The right pane now has an "Outgoing" tab listing every wikilink / embed in the current note, with each target resolved to its note (via title-or-alias lookup) and a clear "unresolved" badge for dangling links. Embeds are tinted orange to match the graph view's edge colours. Backed by new `GET /api/notes/{id}/outgoing`
- Fix Tags pane navigation — clicking a note inside a tag bucket now jumps to it (was previously broken due to a payload shape mismatch with the parent's onSelect handler)

## 1.1.7

- **Note templates** — Obsidian-style template library for new notes (separate from the board templates added in 0.9.4). Six seeded system templates: Daily journal, Meeting note, Book review, Project brief, Bug report, Cornell notes. Click 📋 in the sidebar header to open the picker; selecting a template creates a note in the same folder you're working in, with `{{date}}`, `{{time}}`, `{{title}}`, `{{datetime}}`, and parameterised `{{date:%Y-%m}}`-style variables substituted. CRUD endpoints under `/api/note-templates/` let you save your own templates; system templates are read-only

## 1.1.6

- **Pinned (Bookmarks) sidebar section** — Obsidian's Bookmarks pane equivalent. The sidebar now surfaces a top-level 📌 Pinned section above Recent, listing every pinned note and board (alphabetically) so you can jump back to important docs with one click. Pin/unpin via the existing right-click context menu — no schema changes; the section just elevates the existing `pinned` flag

## 1.1.5

- **Unlinked mentions** — Obsidian-style sister panel to backlinks. The Backlinks tab now shows two sections: actual wikilink/embed references *and* a new "Unlinked mentions" group of notes whose body contains this note's title (or any alias) literally but doesn't link to it. Word-boundary matching so `Project Atlas` doesn't match `XProject Atlas2`; mentions that already appear in brackets are filtered out so you only see text that *could* be linked. Served by new `GET /api/notes/{id}/unlinked_mentions`

## 1.1.4

- **Folder notes** — pin one note as a folder's "index" page, just like the Obsidian Folder Notes community plugin. Right-click a folder → **Set folder note** to pick any note inside it; the folder header then becomes a clickable dotted-underline link that opens that note. Right-click again to change or clear. Backend: `folders.folder_note_id` (nullable FK with `ON DELETE SET NULL`) + idempotent migration for existing DBs; PATCH validates the referenced note exists

## 1.1.3

- **Tags pane** — Obsidian-style tag aggregation. Right-pane now has a Tags tab that lists every `#tag` used across notes (count desc, then alphabetical). Picks up tags from inline body hashtags **and** frontmatter `tags:` (both flow `[a, b]` and block-list forms). Skips fenced code blocks so `# python` shebangs don't yield bogus tags. Click a tag to expand the notes that contain it; click a note to jump there. Served by new `GET /api/notes/tags`

## 1.1.2

- **Graph view** — Obsidian's signature feature. Click 🕸️ in the sidebar header to open a force-directed graph of every non-archived note, with edges drawn for resolved wikilinks (cobalt) and embeds (orange). Node radius scales with link degree, hover dims unrelated edges, click jumps into that note. Backend serves the graph via `GET /api/notes/graph`; aliases resolve as edges to the canonical note, dangling links and self-loops are dropped. Layout runs entirely in the browser — no extra dependencies, no service worker

## 1.1.1

- **Hover preview for wikilinks** — hovering a `[[wikilink]]` in the preview now opens a small popup with the linked note's icon, title, and the first ~700 chars of its body, just like Obsidian. 350 ms hover delay debounces accidental triggers; popup flips up if it would clip below the viewport; "not found" state shown when the target doesn't resolve

## 1.1.0

- **YAML frontmatter / Properties** — notes that start with a `---` fence block now render the parsed key/value pairs as a "Properties" panel above the body, just like Obsidian. Supports scalars (string, number, bool, null), flow lists (`tags: [a, b]`), and block lists (`tags:\n  - a\n  - b`). Common keys get a leading emoji (🏷️ tags, 🪪 aliases, 📅 date, 👤 author, 🚦 status, ⭐ priority). The frontmatter block is hidden from the rendered markdown and excluded from the editor's word count

## 1.0.9

- **Note aliases** — alternative names that wikilinks resolve to, mirroring Obsidian's frontmatter `aliases:`. New `note_aliases` table + `/api/notes/{id}/aliases` GET/POST/DELETE endpoints; `/api/notes/resolve` now falls back to alias lookup, so `[[Alt Name]]` jumps to the canonical note. Right-pane gains an Aliases tab to add/remove aliases inline; collisions with an existing note title return 409 so the canonical title always wins

## 1.0.8

- **Random note** — new 🎲 button in the sidebar header opens a uniformly-random non-archived note (skipping the currently-open one when possible). Mirrors Obsidian's Random Note core plugin; useful for surprise re-discovery of older notes

## 1.0.7

- **Recent files** — sidebar now shows a 🕘 Recent section listing the last five lists/notes/boards you opened, ordered most-recent-first. Clicking jumps back to that entity; archived and deleted entries auto-fall out. State persists per-browser in `localStorage` (`lists_recent`), mirroring Obsidian's Recent Files core plugin

## 1.0.6

- **Word & character count** — the note editor now shows a live `N words · N characters` status bar at the bottom of the workspace, just like Obsidian's footer. Counts strip code fences, inline code, callout markers, and wikilink brackets so the number reflects prose, not markdown plumbing

## 1.0.5

- **Daily notes** — Obsidian-style date-titled notes for journaling. Click 📅 Today in the sidebar header, or press `Ctrl+Alt+T` from anywhere, to open today's note (auto-created on first use with title `YYYY-MM-DD` and 📅 icon). New `POST /api/notes/daily?date=YYYY-MM-DD` endpoint creates-or-returns a daily note for any date, so future calendar / weekly views can hook into it

## 1.0.4
- Add **"What's new"** popup — when you open Lists after an update, a dismissable modal shows the changelog entries for every version released since your last visit. Markers persist per-browser via `localStorage` (`lists_whatsnew_lastSeen`); first visit silently marks the current version as seen so users don't get a wall of historical changelog on first install

## 1.0.3

- Fix sticky card body text: use prose-neutral on light-background cards so body text inherits dark colour

## 1.0.2

- Fix board card checkboxes: clicking a `- [ ]` checkbox now toggles it (native toggle was blocked by `preventDefault`)

## 1.0.1

- Board cards now auto-expand vertically to fit all content (height is no longer locked; ReactFlow measures natural DOM height)
- Sticky/light-background cards get black text in preview mode and a square minimum height (minHeight = card width); textarea stays white-text on its own dark background for visibility

## 1.0.0

- Fix board card checkboxes: clicking a `- [ ] task` checkbox now toggles it and saves immediately (onToggleChecklist was never wired to CardNode's NotePreview)

## 0.9.9

- Drag & drop lists, notes, and boards between folders in the sidebar; drop on a folder to move into it, drop on the Unfiled section to remove from all folders; drop targets highlight with a blue ring on hover

## 0.9.8

- Fix: dragging a card out of a group frame now clears its group membership (parent_group_id was never set to null when dropped outside all groups)

## 0.9.7

- Fix board image attachments returning 404 when the URL ends in a file extension (nginx `^~` prefix match for `/api/` prevents static-asset regex from intercepting API routes)
- Fix board template picker: inserting a template now actually creates the card (null color/width/height values caused Pydantic 422 validation failure, silently swallowed)

## 0.9.6

- Fix context menus: Change icon and Move to folder submenus are now reachable and their items can be clicked (fixed hover race + mousedown-before-click race with portaled submenus)

## 0.9.5

- Fix startup crash on upgrade (`sqlite3.OperationalError: no such column: parent_group_id`): run board_nodes column migration before executing the base SCHEMA so that indexes referencing newer columns succeed on older databases

## 0.9.4

- Card templates: pick from a starter library (Sticky, Checklist, Meeting note, Link bookmark, Code snippet, Quote) via the new 🧩 Templates toolbar button or press `t` on the canvas to open the picker at the cursor
- Quick capture: press `c` on the canvas to drop a blank card at the cursor
- User templates: create, rename, and delete your own templates through the `/api/board-templates` CRUD endpoints (system templates remain read-only)

## 0.9.3

- Global search: press ⌘K / Ctrl+K anywhere to open a palette that searches boards, notes, and card bodies with FTS5 ranking and prefix matching
- Boards: new 🔗 Backlinks drawer shows every board that portals into this board and every card that wikilinks to it; one click jumps to the source
- Notes: new `/api/notes/{id}/board_backlinks` endpoint exposes board refs + card mentions for future note-side panels
- Backend: FTS5 `search_index` auto-populates and stays in sync via triggers on boards / notes / card-kind board_nodes; falls back to LIKE scans on SQLite builds without FTS5

## 0.9.2

- Boards: new `board` portal node — embed any board on the canvas and double-click to navigate into it
- Boards: portals show live node/edge counts and a last-modified timestamp; stale portals become tombstones if the target board is deleted
- Boards: drag a board from the sidebar onto the canvas, or use the 🗂️ Add board toolbar picker
- Boards: backend rejects self-referential portals and keeps `ref_summary` in sync with the target board

## 0.9.1

- Boards: new `group` node — a dashed coloured frame with a title bar that corrals related cards
- Boards: drag a node onto a group to attach it; dragging the group moves all members together
- Boards: right-click any node with neighbours selected to **Group selection**; right-click a group to **Ungroup**; right-click a member to **Remove from group**
- Boards: 📦 New group toolbar button — click to drop at viewport center, or drag to place
- Boards: groups are resizable; child positions persist atomically when the parent moves

## 0.9.0

- Boards: drop, paste, or upload images and files directly onto the canvas
- Boards: new `image` node renders a thumbnail with click-to-zoom lightbox and editable alt text
- Boards: new `file` node shows MIME, size, and a download link for attachments like PDFs, zips, audio, or video
- Boards: 📎 Upload toolbar button; `Ctrl/Cmd+V` paste on the canvas creates image cards; OS file drag-drop also supported
- Boards: duplicating a board now copies its attachment files too; deleting the last node that references an attachment purges the file from disk

## 0.8.7

- Boards: removed confusing Strict/Loose connect toggle; strict mode is now always on (hover a node to see handle dots, drag from them to connect)

## 0.8.6

- Fix: board note cards no longer crash with "Syntax error" from mermaid — mermaid blocks render as a `📊 Diagram` placeholder in card previews; truncated code fences are auto-closed

## 0.8.5

- Fix: notes now correctly open in Preview mode (editorMode state was in App.jsx, not NoteEditor)

## 0.8.4

- Notes: default mode is now Preview (was Split) — click Source or Split in the toolbar to edit
- Notes: Outline/Backlinks sidebar is hidden by default; shows a slim ☰ Outline toggle button; ✕ to hide

## 0.8.3

- Boards: fix newly-added list/note nodes showing "deleted" immediately — POST response has no ref_summary so the optimistic node now carries the known item data as ref_summary
- Boards: tighten tombstone detection to only fire when ref_id is set but ref_summary is absent (genuine deletion), not simply missing on fresh nodes

## 0.8.2

- Boards: fix "+ Card / List / Note" buttons not adding anything (trailing-slash mismatch between frontend and FastAPI routes)
- Boards: drag nodes from the toolbar to place them exactly, or click to drop at viewport center
- Boards: drag lists and notes straight from the sidebar onto the board canvas
- Boards: clearer toolbar iconography (🗒️ card / 📋 list / 📄 note / ⇄ connect) with labels
- Boards: use `screenToFlowPosition` for accurate drop coordinates under pan/zoom

## 0.8.1

- Sidebar: consistent icons for new list (📋), note (📄) and board (🗂️) creation buttons — replaces ambiguous bare +

## 0.8.0

- Boards: infinite-canvas workspace (reactflow) with List, Note and Card nodes
- Boards: connect nodes with directional edges; bulk-move autosave
- Boards: right-click context menu for nodes/edges; keyboard delete with input guard
- Boards: tombstone rendering when a referenced list or note has been deleted
- Boards: pan/zoom viewport persisted per board
- Sidebar: boards listed per folder with full context menu (rename, duplicate, move, pin, archive, delete)
- API: new /api/boards endpoints (CRUD, duplicate, bulk positions, viewport, nodes, edges)

## 0.7.0

- Notes — new Obsidian-parity markdown note system (wikilinks, embeds, backlinks, callouts, KaTeX, Mermaid, code highlighting, GFM tables, clickable checklists)
- Split-view editor (CodeMirror source + live preview) with solo toggles
- Note-specific AI actions: summarize, continue, rewrite-in-tone, extract tasks to a list, generate outline
- Unified sidebar: folders now hold Lists and Notes together
- Right-side panel shows Outline + Backlinks for the active note
- Keyboard shortcuts: Ctrl+N (new note), Ctrl+Enter (toggle preview)

## 0.6.0

- PC-style right-click context menus on folders, lists, items, subtasks and tag chips
- Deep-copy duplicate for folders, lists and items via new `/duplicate` endpoints
- Move lists across folders (or to Unfiled) and items between lists straight from the menu
- Inline rename (F2) for folders, lists, items and subtasks; confirm dialog on delete
- Assign / Spiciness / Priority / Change-icon submenus; tag rename, recolor, detach, delete-globally
- Keyboard shortcuts: F2 rename, Delete (with confirm), Ctrl+D duplicate item
- Tag rename now returns 409 instead of 500 on unique-name collision

## 0.5.0

- AI provider is now configured directly in the add-on options (no Storage dependency)
- Add `ai_provider` (gemini/claude/ollama), `ai_gemini_api_key`, `ai_gemini_model`,
  `ai_claude_api_key`, `ai_claude_model`, `ai_ollama_url`, `ai_ollama_model` to add-on schema
- AI config is read from `/data/options.json` at runtime; changes take effect on next restart

## 0.4.0

- Design-system polish: apply GlitchyRee tokens (International Orange + Cobalt Blue) across the frontend
- Self-host Space Grotesk / Inter / JetBrains Mono via `public/fonts/` + `src/styles/design-tokens.css`
- Tailwind extended with `brand.*`, `surface.*`, `ink.*`, `semantic.*` colour tokens
- Spiciness slider gets a custom orange→gold gradient track with a glowing thumb
- AI job toast uses cobalt + shimmer animation; compile/detail dialogs use 2xl radii and brand glows
- Sidebar and list headers switch to the Space Grotesk display face

## 0.3.0

- Goblin-Tools-style AI features powered by the HA-storage provider config
- `POST /api/ai/breakdown` — spiciness-driven subtask breakdown (async, single-flight per-kind)
- `POST /api/ai/estimate` — AI time estimate, writes `estimate_min`/`estimate_max` onto the item
- `POST /api/ai/compile` — brain-dump → ordered items appended to a list (async)
- `POST /api/ai/formalize` — rewrite text in one of five tones (formal / casual / concise / kind / firm)
- `GET /api/ai/jobs/{task_id}` — poll async jobs for status, logs, and result
- Frontend: ✨ Compile dialog on list header, 🪄 Break down / ⏱️ Estimate / ✏️ Formalize buttons in item detail, AI job toast for async progress
- AI-generated subtasks are tagged in the DB (`ai_generated=1`) and re-running breakdown replaces only the AI-generated ones

## 0.2.0

- Paired Home Assistant custom integration `ha_lists` at submodule root
- Config flow with Supervisor add-on auto-discovery + `/api/health` connection test
- DataUpdateCoordinator polls the add-on every 60 s (health, persons, lists, open items)
- Todo entities: one per non-archived list, one per active person; toggling completion hits `POST /api/items/{id}/complete` or `/reopen`
- Sensors: household overdue count, household open count, per-person open count
- Calendar entity surfaces items with `due_at` in the HA calendar
- Sidebar iframe panel registered on config entry setup, pointing at the add-on ingress URL

## 0.1.0

- Initial scaffold: add-on manifest, Dockerfile (multi-stage), nginx reverse proxy with ingress-path injection, s6-overlay services
- FastAPI backend skeleton with SQLite schema at `/data/lists.db` (folders, lists, items, subtasks, tags)
- CRUD routers for folders, lists, items, subtasks, tags
- Persons sync from Home Assistant (6-hour refresh)
- Frontend shell: React 18 + Vite + Tailwind, folder sidebar / list view / item detail
- Backend test suite with tmp_db fixture
