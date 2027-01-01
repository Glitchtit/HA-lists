import Outline from './Outline';
import Backlinks from './Backlinks';
import Aliases from './Aliases';
import TagsPane from './TagsPane';
import OutgoingLinks from './OutgoingLinks';

export default function NotesRightPane({ note, onJump, onSelect, onTagRenamed }) {
  if (!note) return null;
  return (
    <section aria-label="About this note" className="h-full min-h-0 overflow-y-auto pt-1.5 pb-6">
      <Outline body={note.body || ''} onJump={onJump} />
      <Backlinks noteId={note.id} onSelect={onSelect} />
      <OutgoingLinks noteId={note.id} onSelect={onSelect} />
      <Aliases noteId={note.id} />
      <TagsPane onSelect={onSelect} onRenamed={onTagRenamed} />
    </section>
  );
}
