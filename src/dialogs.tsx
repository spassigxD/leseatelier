import { ArrowDown, ArrowUp, GripVertical, RotateCw, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { inspectPdf } from './pdf';
import { deleteBook, saveBook, type Book, type DraftChapter, type Settings } from './storage';

export function Dialog({ title, children, onClose, busy = false, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement;
    dialog?.showModal();
    return () => {
      if (dialog?.open) dialog.close();
      queueMicrotask(() => { if (opener instanceof HTMLElement && opener.isConnected) opener.focus(); });
    };
  }, []);
  return (
    <dialog
      ref={ref} className={wide ? 'dialog dialog-wide' : 'dialog'} aria-label={title}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => { if (!busy && event.target === event.currentTarget) onClose(); }}
    >
      <div className="dialog-inner">
        <div className="dialog-heading">
          <h2>{title}</h2>
          <button className="icon-button" aria-label="Schließen" onClick={onClose} disabled={busy}><X size={20} /></button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function titleFromFile(name: string) { return name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Unbenannt'; }

export function BookEditor({ book, incoming, onSaved, onDeleted, onClose }: {
  book?: Book; incoming?: File[]; onSaved: (book: Book) => void; onDeleted: (id: string) => void; onClose: () => void;
}) {
  const [title, setTitle] = useState(book?.title ?? '');
  const [chapters, setChapters] = useState<DraftChapter[]>(book?.chapters ?? []);
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [over, setOver] = useState(false);
  const [dragged, setDragged] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const reading = useRef(false);
  const initialImport = useRef(false);

  async function addFiles(files: File[]) {
    if (!files.length || reading.current) return;
    reading.current = true;
    setBusy(true);
    setMessages([]);
    const added: DraftChapter[] = [];
    const errors: string[] = [];
    try {
      for (const file of files) {
        try {
          const pages = await inspectPdf(file);
          added.push({ id: crypto.randomUUID(), filename: file.name, title: titleFromFile(file.name), pages, file });
        } catch (error) {
          errors.push(`${file.name}: ${error instanceof Error ? error.message : 'Die Datei konnte nicht geöffnet werden.'}`);
        }
      }
      setChapters((list) => [...list, ...added]);
      if (added.length) setTitle((text) => text.trim() ? text : added[0].title);
      setMessages(errors);
    } finally {
      setBusy(false);
      reading.current = false;
    }
  }

  useEffect(() => {
    if (incoming && !initialImport.current) {
      initialImport.current = true;
      void addFiles(incoming);
    }
  }, [incoming]);

  function move(from: number, to: number) {
    if (from < 0 || from === to || to < 0 || to >= chapters.length) return;
    setChapters((list) => {
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  }

  async function submit() {
    if (busy || saving || !title.trim() || !chapters.length) return;
    setSaving(true);
    setMessages([]);
    const next = {
      id: book?.id ?? crypto.randomUUID(),
      title: title.trim(),
      created: book?.created ?? Date.now(),
      chapters: chapters.map(({ id, filename, pages, title: label }) => ({ id, filename, pages, title: label.trim() || titleFromFile(filename) })),
    };
    try {
      await saveBook(next, chapters, book);
      void navigator.storage?.persist?.().catch(() => undefined);
      onSaved(next);
    } catch (error) {
      setMessages([error instanceof DOMException && error.name === 'QuotaExceededError'
        ? 'Der Browser hat nicht genug freien Speicher. Entferne nicht benötigte Bücher oder wähle kleinere PDFs.'
        : 'Das Buch konnte nicht gespeichert werden. Prüfe, ob dein Browser lokalen Speicher erlaubt, und versuche es erneut.']);
    } finally { setSaving(false); }
  }

  async function removeBook() {
    if (!book) return;
    setSaving(true);
    try {
      await deleteBook(book);
      onDeleted(book.id);
    } catch {
      setMessages(['Das Buch konnte nicht gelöscht werden. Bitte versuche es erneut.']);
    } finally { setSaving(false); }
  }

  return (
    <Dialog title={book ? 'Buch bearbeiten' : 'Ein neues Buch'} wide onClose={onClose} busy={busy || saving}>
      <p className="dialog-copy">Jede PDF wird ein Kapitel. Die Dateien bleiben auf diesem Gerät.</p>
      <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <label className="field">Buchtitel<input maxLength={150} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="z. B. Meine Reiselektüre" required disabled={saving} /></label>
        <input ref={input} type="file" accept=".pdf,application/pdf" multiple hidden onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = '';
          void addFiles(files);
        }} />
        <button
          type="button" className={`upload-zone${over ? ' is-over' : ''}`} onClick={() => input.current?.click()} disabled={busy || saving}
          onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault(); event.stopPropagation(); setOver(false);
            if (!saving) void addFiles(Array.from(event.dataTransfer.files));
          }}
        >
          {busy ? <RotateCw size={19} className="spin" /> : <Upload size={19} />}
          <span><strong>{busy ? 'PDFs werden geprüft …' : chapters.length ? 'Weitere PDFs hinzufügen' : 'PDFs auswählen'}</strong><small>oder Dateien hierher ziehen</small></span>
        </button>
        {chapters.length > 0 && (
          <section className="editor-chapters" aria-label="Kapitelreihenfolge">
            <h3 className="section-label">Kapitelreihenfolge</h3>
            <ol>
              {chapters.map((chapter, index) => (
                <li key={chapter.id} className={dragged === chapter.id ? 'is-dragged' : ''}
                  onDragOver={(event) => { if (dragged) event.preventDefault(); }}
                  onDrop={(event) => {
                    if (!dragged) return;
                    event.preventDefault();
                    move(chapters.findIndex(({ id }) => id === dragged), index);
                    setDragged(undefined);
                  }}
                >
                  <span className="grip" aria-hidden="true" draggable={!saving}
                    onDragStart={(event) => { event.dataTransfer.setData('text/plain', chapter.id); event.dataTransfer.effectAllowed = 'move'; setDragged(chapter.id); }}
                    onDragEnd={() => setDragged(undefined)}
                  ><GripVertical size={18} /></span>
                  <span className="edit-chapter-index" aria-hidden="true">{index + 1}</span>
                  <div className="edit-chapter-label">
                    <input aria-label={`Titel für Kapitel ${index + 1}`} maxLength={150} value={chapter.title}
                      disabled={saving} onChange={(event) => setChapters((list) => list.map((item) => item.id === chapter.id ? { ...item, title: event.target.value } : item))}
                    />
                    <small title={chapter.filename}>{chapter.filename} · {chapter.pages} {chapter.pages === 1 ? 'Seite' : 'Seiten'}</small>
                  </div>
                  <button type="button" className="icon-button" aria-label={`Kapitel ${index + 1} nach oben`} disabled={index === 0 || saving} onClick={() => move(index, index - 1)}><ArrowUp size={16} /></button>
                  <button type="button" className="icon-button" aria-label={`Kapitel ${index + 1} nach unten`} disabled={index === chapters.length - 1 || saving} onClick={() => move(index, index + 1)}><ArrowDown size={16} /></button>
                  <button type="button" className="icon-button" aria-label={`Kapitel ${index + 1} entfernen`} disabled={saving} onClick={() => setChapters((list) => list.filter(({ id }) => id !== chapter.id))}><X size={17} /></button>
                </li>
              ))}
            </ol>
          </section>
        )}
        {messages.length > 0 && <ul className="message" role="alert">{messages.map((message, index) => <li key={index}>{message}</li>)}</ul>}
        {confirmDelete ? (
          <div className="confirm">
            <p>Dieses Buch und seine PDFs wirklich von diesem Gerät löschen?</p>
            <button type="button" className="quiet-button" disabled={saving} onClick={() => setConfirmDelete(false)}>Behalten</button>
            <button type="button" className="danger-button" disabled={saving} onClick={() => void removeBook()}>Endgültig löschen</button>
          </div>
        ) : (
          <div className="dialog-actions">
            {book && <button type="button" className="quiet-button delete-book" disabled={busy || saving} onClick={() => setConfirmDelete(true)}><Trash2 size={16} /> Buch löschen</button>}
            <button type="button" className="quiet-button" disabled={busy || saving} onClick={onClose}>Abbrechen</button>
            <button type="submit" className="primary-button" disabled={!chapters.length || !title.trim() || busy || saving}>
              {saving ? 'Wird gespeichert …' : book ? 'Änderungen speichern' : 'Buch erstellen'}
            </button>
          </div>
        )}
      </form>
    </Dialog>
  );
}

export function SettingsDialog({ settings, reduced, onChange, onClose }: {
  settings: Settings; reduced: boolean; onChange: (value: Settings) => void; onClose: () => void;
}) {
  const toggle = (key: keyof Settings) => onChange({ ...settings, [key]: !settings[key] });
  return (
    <Dialog title="Leseeinstellungen" onClose={onClose}>
      <div className="setting-list">
        <label><span><strong>Dunkelmodus</strong><small>Dunkle Oberfläche für abends.</small></span>
          <input type="checkbox" role="switch" checked={settings.dark} onChange={() => toggle('dark')} />
        </label>
        {settings.dark && (
          <label><span><strong>Dunkles Papier</strong><small>Dunkler Hintergrund und hellere Schrift, soweit vom PDF trennbar. Bilder, Grafiken und Scans behalten ihre Farben.</small></span>
            <input type="checkbox" role="switch" checked={settings.darkPaper} onChange={() => toggle('darkPaper')} />
          </label>
        )}
        <label><span><strong>Umblätteranimation</strong><small>{reduced ? 'Dein System wünscht weniger Bewegung. Das hat Vorrang.' : 'Seitenwechsel mit sichtbarer Papierbewegung.'}</small></span>
          <input type="checkbox" role="switch" checked={settings.animation} onChange={() => toggle('animation')} />
        </label>
        <label><span><strong>Einzelseiten</strong><small>Auch auf breiten Bildschirmen nur eine Seite zeigen.</small></span>
          <input type="checkbox" role="switch" checked={settings.singlePage} onChange={() => toggle('singlePage')} />
        </label>
      </div>
      <div className="dialog-actions"><button className="quiet-button" onClick={onClose}>Fertig</button></div>
    </Dialog>
  );
}

export function InstallDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="Leseatelier installieren" onClose={onClose}>
      <p className="dialog-copy">Öffne zuerst die vollständige Leseatelier-Website im Browser. Die Vorschau im Projekt ist keine installierbare App.</p>
      <ul className="install-steps">
        <li><strong>Windows:</strong> Wähle im Menü von Chrome oder Edge <em>Leseatelier installieren</em> bzw. <em>Diese Website als App installieren</em>.</li>
        <li><strong>Android:</strong> Wähle im Chrome-Menü <em>App installieren</em> oder <em>Zum Startbildschirm hinzufügen</em>.</li>
        <li><strong>iPhone oder iPad:</strong> Öffne Leseatelier in Safari und wähle im Teilen-Menü <em>Zum Home-Bildschirm</em>.</li>
      </ul>
      <div className="dialog-actions"><button className="quiet-button" onClick={onClose}>Fertig</button></div>
    </Dialog>
  );
}
