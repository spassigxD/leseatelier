import { BookOpen, BookOpenText, ChevronDown, ChevronRight, Download, Ellipsis, Library, LockKeyhole, Moon, Plus, Settings2, Sun, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource-variable/inter';
import '@fontsource-variable/lora';
import '@fontsource-variable/lora/wght-italic.css';
import './pdf-text.css';
import './styles.css';
import { BookEditor, InstallDialog, SettingsDialog } from './dialogs';
import { Reader, useMedia } from './reader';
import { defaults, demo, putPosition, putSelected, putSettings, readLibrary, resolvePosition, type Book, type Position, type Settings } from './storage';

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

function App() {
  const [books, setBooks] = useState<Book[]>([]);
  const [positions, setPositions] = useState<Record<string, Position>>({});
  const [selected, setSelected] = useState(demo.id);
  const [settings, setSettings] = useState<Settings>(defaults);
  const [loaded, setLoaded] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [modal, setModal] = useState<{ type: 'edit'; book?: Book; files?: File[] } | { type: 'settings' | 'install' }>();
  const [warning, setWarning] = useState('');
  const [dragging, setDragging] = useState(false);
  const [install, setInstall] = useState<InstallEvent>();
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone);
  const mobile = useMedia('(max-width: 965px)');
  const spreadSpace = useMedia('(min-width: 675px)');
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const book = books.find(({ id }) => id === selected) ?? demo;
  const position = positions[book.id];
  const { chapter } = resolvePosition(book, position);
  const dragDepth = useRef(0);
  const libraryButton = useRef<HTMLButtonElement>(null);
  const closeLibraryButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void readLibrary().then((saved) => {
      setBooks(saved.books);
      setPositions(saved.positions);
      setSelected(saved.selected);
      setSettings(saved.settings);
    }).catch(() => {
      setWarning('Auf die lokale Bibliothek kann nicht zugegriffen werden. Das Beispielbuch bleibt verfügbar.');
    }).finally(() => setLoaded(true));
    const show = (event: Event) => { event.preventDefault(); setInstall(event as InstallEvent); };
    const complete = () => { setInstalled(true); setInstall(undefined); };
    window.addEventListener('beforeinstallprompt', show);
    window.addEventListener('appinstalled', complete);
    return () => {
      window.removeEventListener('beforeinstallprompt', show);
      window.removeEventListener('appinstalled', complete);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = settings.dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', settings.dark ? '#222923' : '#f5f0e7');
  }, [settings.dark]);

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
    if (mobile) requestAnimationFrame(() => libraryButton.current?.focus());
  }, [mobile]);

  useEffect(() => {
    if (!libraryOpen || !mobile) return;
    closeLibraryButton.current?.focus();
    const dismiss = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) closeLibrary(); };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [closeLibrary, libraryOpen, mobile]);

  const updatePosition = useCallback((next: Position) => {
    setPositions((all) => ({ ...all, [book.id]: next }));
    void putPosition(book.id, next).catch(() => setWarning('Der Lesestand konnte nicht dauerhaft gespeichert werden.'));
  }, [book.id]);

  function chooseBook(id: string) {
    setSelected(id);
    closeLibrary();
    void putSelected(id).catch(() => setWarning('Das zuletzt geöffnete Buch konnte nicht gespeichert werden.'));
  }

  function updateSettings(next: Settings) {
    setSettings(next);
    void putSettings(next).catch(() => setWarning('Die Einstellungen konnten nicht dauerhaft gespeichert werden.'));
  }

  async function installApp() {
    if (install) {
      try {
        await install.prompt();
        const choice = await install.userChoice;
        if (choice.outcome === 'accepted') setInstalled(true);
        setInstall(undefined);
        return;
      } catch { setInstall(undefined); }
    }
    setModal({ type: 'install' });
  }

  function openEditor(next?: Book) {
    setLibraryOpen(false);
    setModal({ type: 'edit', book: next });
  }

  const allBooks = [...books, demo];
  const showLibrary = mobile && libraryOpen;

  return (
    <div className="app-shell"
      onDragEnter={(event) => {
        if (modal || !event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
      onDragLeave={(event) => {
        if (modal || !dragDepth.current) return;
        event.preventDefault();
        if (--dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        if (!modal && loaded) {
          setLibraryOpen(false);
          setModal({ type: 'edit', files: Array.from(event.dataTransfer.files) });
        }
      }}
    >
      {showLibrary && <button className="sidebar-backdrop" onClick={closeLibrary} aria-label="Bibliothek schließen" tabIndex={-1} />}
      <aside className="sidebar" id="bibliothek" aria-label="Bibliothek" data-open={showLibrary} inert={mobile && !showLibrary}>
        <div className="brand">
          <div className="brand-icon"><BookOpen size={23} strokeWidth={1.6} /></div>
          <div><p>Leseatelier<span>.</span></p><small>PDF-LESEPLATZ</small></div>
          <button ref={closeLibraryButton} className="icon-button sidebar-close" aria-label="Seitenmenü schließen" onClick={closeLibrary}><X size={21} /></button>
        </div>
        <button className="primary-button add-book" onClick={() => openEditor()} disabled={!loaded}><Plus size={19} /> PDF hinzufügen</button>

        <nav className="library-nav" aria-label="Bücher">
          <h2 className="eyebrow"><Library size={15} /> Bibliothek</h2>
          {allBooks.map((item) => {
            const active = item.id === book.id;
            return (
              <button key={item.id} className="library-book" aria-current={active ? 'true' : undefined} onClick={() => chooseBook(item.id)} disabled={!loaded}>
                <span className="mini-cover"><BookOpenText size={17} strokeWidth={1.5} /></span>
                <span className="library-book-label"><strong>{item.title}</strong><small>{item.id === demo.id ? 'Beispielbuch' : `${item.chapters.length} Kapitel`}</small></span>
                {active && <ChevronRight className="book-selected" size={16} aria-hidden="true" />}
              </button>
            );
          })}
        </nav>

        <nav className="chapters-nav" aria-label="Kapitel">
          <h2 className="eyebrow">In diesem Buch</h2>
          <ol>
            {book.chapters.map((item, index) => (
              <li key={item.id}>
                <button aria-current={item.id === chapter.id ? 'location' : undefined} disabled={!loaded} onClick={() => {
                  updatePosition({ chapterId: item.id, page: 1 });
                  closeLibrary();
                }}>
                  <span>{String(index + 1).padStart(2, '0')}</span><strong>{item.title}</strong>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className="sidebar-footer">
          {!installed && <button className="install-link" onClick={() => void installApp()}><Download size={17} /> App installieren</button>}
          <div className="local-note"><LockKeyhole size={15} /><span>Deine PDFs bleiben auf diesem Gerät.</span></div>
        </div>
      </aside>

      <main className="main" inert={showLibrary}>
        <header className="topbar">
          <div className="crumbs">
            <button className="mobile-library" ref={libraryButton} aria-controls="bibliothek" aria-expanded={showLibrary} onClick={() => setLibraryOpen(true)}><Library size={18} /><span>Bibliothek</span></button>
            <span className="desktop-crumb">Bibliothek</span><ChevronRight size={14} className="crumb-chevron" /><span className="crumb-current">{book.title}</span>
          </div>
          <div className="top-actions">
            <button className="icon-button mobile-add" aria-label="PDF hinzufügen" title="PDF hinzufügen" onClick={() => openEditor()} disabled={!loaded}><Plus size={22} /></button>
            {book.id !== demo.id && <button className="icon-button" aria-label="Buch bearbeiten" title="Buch bearbeiten" onClick={() => openEditor(book)}><Ellipsis size={22} /></button>}
            <button className="icon-button" aria-label="Dunkelmodus" aria-pressed={settings.dark} title={settings.dark ? 'Hellmodus einschalten' : 'Dunkelmodus einschalten'} onClick={() => updateSettings({ ...settings, dark: !settings.dark })} disabled={!loaded}>
              {settings.dark ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <button className="icon-button settings-button" aria-label="Leseeinstellungen" title="Leseeinstellungen" onClick={() => setModal({ type: 'settings' })} disabled={!loaded}><Settings2 size={20} /></button>
          </div>
        </header>
        {warning && <div className="app-warning" role="status">{warning}<button className="icon-button" aria-label="Meldung schließen" onClick={() => setWarning('')}><X size={16} /></button></div>}
        <div className="reader-heading">
          <div className="reader-tag"><span /><BookOpen size={13} /><span className="tag-text">Im Leseatelier</span><span /></div>
          <h1>{book.title}</h1>
          {mobile ? (
            <button className="current-chapter" aria-label={`Kapitel wählen (${chapter.title})`} onClick={() => setLibraryOpen(true)}>
              {String(book.chapters.indexOf(chapter) + 1).padStart(2, '0')} <span>·</span> {chapter.title}<ChevronDown size={14} />
            </button>
          ) : (
            <p className="current-chapter">{String(book.chapters.indexOf(chapter) + 1).padStart(2, '0')} <span>·</span> {chapter.title}</p>
          )}
        </div>
        {loaded ? <Reader key={book.id} book={book} position={position} animate={settings.animation && !reduced} double={!settings.singlePage && spreadSpace} onPosition={updatePosition} /> : <p className="splash" role="status">Die Bibliothek wird geöffnet …</p>}
      </main>
      {dragging && <div className="global-drop"><Upload size={30} /> PDFs hier ablegen</div>}
      {modal?.type === 'edit' && <BookEditor book={modal.book} incoming={modal.files} onClose={() => setModal(undefined)}
        onSaved={(next) => {
          setBooks((list) => [next, ...list.filter(({ id }) => id !== next.id)].sort((a, b) => b.created - a.created));
          setSelected(next.id);
          setModal(undefined);
        }}
        onDeleted={(id) => {
          setBooks((list) => list.filter((item) => item.id !== id));
          setPositions((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id)));
          setSelected(demo.id);
          setModal(undefined);
        }} />}
      {modal?.type === 'settings' && <SettingsDialog settings={settings} reduced={reduced} onChange={updateSettings} onClose={() => setModal(undefined)} />}
      {modal?.type === 'install' && <InstallDialog onClose={() => setModal(undefined)} />}
    </div>
  );
}

registerSW({ immediate: true });
createRoot(document.getElementById('root')!).render(<App />);
