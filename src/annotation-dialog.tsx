import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Dialog } from './dialogs';
import { noAnnotations, pageKey, type Chapter, type PageAnnotations, type Position } from './storage';

type Content = typeof noAnnotations;

export function AnnotationDialog({ chapter, pages, initial, entries, onChange, onClose }: {
  chapter: Chapter; pages: number[]; initial: number; entries: Record<string, PageAnnotations>;
  onChange: (position: Position, change: (previous: Content) => Content) => Promise<void>;
  onClose: () => void;
}) {
  const [page, setPage] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const position = { chapterId: chapter.id, page };
  const entry = entries[pageKey(position)] ?? noAnnotations;

  return (
    <Dialog title="Notizen & Markierungen" onClose={onClose} busy={busy}>
      <p className="annotation-context"><strong>{chapter.title}</strong> · PDF-Seite {page}</p>
      {pages.length > 1 && <div className="annotation-pages" role="group" aria-label="PDF-Seite auswählen">
        {pages.map((item) => <button key={item} className="quiet-button" aria-pressed={page === item} disabled={busy} onClick={() => setPage(item)}>Seite {item}</button>)}
      </div>}
      <PageAnnotationsEditor key={page} entry={entry} busy={busy} note={drafts[page] ?? entry.note}
        setNote={(value) => setDrafts((all) => ({ ...all, [page]: value }))}
        onChange={async (change) => {
          setBusy(true);
          try { await onChange(position, change); } finally { setBusy(false); }
        }} />
      <p className="annotation-local">Notizen und Markierungen bleiben in diesem Browser.</p>
    </Dialog>
  );
}

function PageAnnotationsEditor({ entry, busy, note, setNote, onChange }: {
  entry: Content; busy: boolean; note: string; setNote: (value: string) => void; onChange: (modify: (previous: Content) => Content) => Promise<void>;
}) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function change(modify: (previous: Content) => Content, confirmation: string) {
    setError('');
    setMessage('');
    try {
      await onChange(modify);
      setMessage(confirmation);
      return true;
    } catch {
      setError('Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut.');
      return false;
    }
  }

  return <>
    <form onSubmit={(event) => {
      event.preventDefault();
      const value = note.trim();
      if (value && value !== entry.note && !busy) {
        void change((previous) => ({ ...previous, note: value }), 'Notiz gespeichert.').then((ok) => { if (ok) setNote(value); });
      }
    }}>
      <label className="field">Seitennotiz
        <textarea value={note} rows={4} maxLength={10000} placeholder="Gedanken zu dieser Seite …" disabled={busy} onChange={(event) => {
          setNote(event.target.value);
          setMessage('');
        }} />
      </label>
      <div className="annotation-note-actions">
        {entry.note && <button className="quiet-button delete-book" type="button" disabled={busy} onClick={() => {
          void change((previous) => ({ ...previous, note: '' }), 'Notiz gelöscht.').then((ok) => { if (ok) setNote(''); });
        }}><Trash2 size={15} /> Notiz löschen</button>}
        <button className="primary-button" disabled={busy || !note.trim() || note.trim() === entry.note}>Notiz speichern</button>
      </div>
    </form>
    <section className="annotation-list" aria-label="Textmarkierungen">
      <h3 className="section-label">Textmarkierungen</h3>
      {entry.highlights.length ? <ul>
        {entry.highlights.map(({ id, quote }) => <li key={id}>
          <q>{quote}</q>
          <button className="icon-button" disabled={busy} aria-label={`Markierung löschen: ${quote}`} title="Markierung löschen" onClick={() => {
            void change((previous) => ({ ...previous, highlights: previous.highlights.filter((item) => item.id !== id) }), 'Markierung gelöscht.');
          }}><Trash2 size={16} /></button>
        </li>)}
      </ul> : <p>Noch kein Text markiert.</p>}
    </section>
    {message && <p className="annotation-confirmation" role="status">{message}</p>}
    {error && <p className="message" role="alert">{error}</p>}
  </>;
}
