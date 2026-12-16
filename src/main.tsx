import { BookOpen, ChevronDown, Download, Moon, PanelLeft, Pencil, Plus, Settings2, Sun, Upload, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/lora/wght.css';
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
  const [libraryBlocked, setLibraryBlocked] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [modal, setModal] = useState<{ type: 'edit'; book?: Book; files?: File[] } | { type: 'settings' | 'install' }>();
  const [warning, setWarning] = useState('');
  const [dragging, setDragging] = useState(false);
  const [install, setInstall] = useState<InstallEvent>();
  const [installed, setInstalled] = useState(() => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone);
  const mobile = useMedia('(max-width: 965px), (max-width: 1099px) and (orientation: portrait)');
  const spreadSpace = useMedia('(min-width: 675px) and (min-height: 500px) and (orientation: landscape), (min-width: 1100px) and (min-height: 500px)');
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const book = books.find(({ id }) => id === selected) ?? demo;
  const position = positions[book.id];
  const { chapter } = resolvePosition(book, position);
  const dragDepth = useRef(0);
  const libraryButton = useRef<HTMLButtonElement>(null);
  const closeLibraryButton = useRef<HTMLButtonElement>(null);
  const drawerTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    void readLibrary(() => setLibraryBlocked(true)).then((saved) => {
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
    document.documentElement.dataset.paper = settings.dark && settings.darkPaper ? 'dark' : 'original';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', settings.dark ? '#212429' : '#f6f5f1');
  }, [settings.dark, settings.darkPaper]);

  const closeLibrary = useCallback(() => {
    setLibraryOpen(false);
    if (libraryOpen) requestAnimationFrame(() => (drawerTrigger.current ?? libraryButton.current)?.focus());
  }, [libraryOpen]);

  useLayoutEffect(() => {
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
  const drawerOpen = mobile && libraryOpen;
  const showLibrary = mobile ? drawerOpen : !sidebarHidden;

  return (
    <div className="app-shell" data-sidebar-hidden={!mobile && sidebarHidden}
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
      {drawerOpen && <button className="sidebar-backdrop" onClick={closeLibrary} aria-label="Bibliothek schließen" tabIndex={-1} />}
      <aside className="sidebar" id="bibliothek" aria-label="Bibliothek" data-open={showLibrary} inert={!showLibrary}>
        <div className="brand">
          <BookOpen size={21} strokeWidth={1.55} aria-hidden="true" />
          <p>Leseatelier</p>
          <button ref={closeLibraryButton} className="icon-button sidebar-close" aria-label="Seitenmenü schließen" onClick={closeLibrary}><X size={21} /></button>
        </div>
        <nav className="library-nav" aria-label="Bücher">
          <h2 className="section-label">Bibliothek</h2>
          {allBooks.map((item) => {
            const active = item.id === book.id;
            return (
              <button key={item.id} className="library-book" aria-current={active ? 'true' : undefined} onClick={() => chooseBook(item.id)} disabled={!loaded}>
                <BookOpen size={16} strokeWidth={1.6} aria-hidden="true" />
                <span className="library-book-label"><strong>{item.title}</strong><small>{item.id === demo.id ? 'Beispielbuch' : `${item.chapters.length} Kapitel`}</small></span>
              </button>
            );
          })}
          <button className="add-book" onClick={() => openEditor()} disabled={!loaded}><Plus size={17} /> PDF hinzufügen</button>
        </nav>

        <nav className="chapters-nav" aria-label="Kapitel">
          <h2 className="section-label">Kapitel</h2>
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
          {!installed && <button className="install-link" onClick={(event) => {
            event.currentTarget.focus();
            void installApp();
          }}><Download size={17} /> App installieren</button>}
        </div>
      </aside>

      <main className="main" inert={drawerOpen} aria-hidden={drawerOpen || undefined}>
        <header className="topbar">
          <button className="icon-button library-toggle" ref={libraryButton} aria-label="Bibliothek" title={showLibrary ? 'Bibliothek ausblenden' : 'Bibliothek öffnen'} aria-controls="bibliothek" aria-expanded={showLibrary} onClick={(event) => {
            if (mobile) { drawerTrigger.current = event.currentTarget; setLibraryOpen(true); }
            else setSidebarHidden(!sidebarHidden);
          }}><PanelLeft size={20} strokeWidth={1.65} /></button>
          <div className="reading-title">
            <h1 title={book.title}>{book.title}</h1>
            {mobile ? (
              <button className="current-chapter" aria-label={`Kapitel wählen (${chapter.title})`} onClick={(event) => {
                drawerTrigger.current = event.currentTarget;
                setLibraryOpen(true);
              }}><span>{chapter.title}</span><ChevronDown size={13} /></button>
            ) : <p className="current-chapter" title={chapter.title}>{chapter.title}</p>}
          </div>
          <div className="top-actions">
            {!showLibrary && <button className="icon-button" aria-label="PDF hinzufügen" title="PDF hinzufügen" onClick={() => openEditor()} disabled={!loaded}><Plus size={21} /></button>}
            {book.id !== demo.id && <button className="icon-button" aria-label="Buch bearbeiten" title="Buch bearbeiten" onClick={() => openEditor(book)}><Pencil size={17} /></button>}
            <button className="icon-button" aria-label="Dunkelmodus" aria-pressed={settings.dark} title={settings.dark ? 'Hellmodus einschalten' : 'Dunkelmodus einschalten'} onClick={() => updateSettings({ ...settings, dark: !settings.dark })} disabled={!loaded}>
              {settings.dark ? <Sun size={19} /> : <Moon size={18} />}
            </button>
            <button className="icon-button" aria-label="Leseeinstellungen" title="Leseeinstellungen" onClick={() => setModal({ type: 'settings' })} disabled={!loaded}><Settings2 size={19} /></button>
          </div>
        </header>
        {warning && <div className="app-warning" role="status">{warning}<button className="icon-button" aria-label="Meldung schließen" onClick={() => setWarning('')}><X size={16} /></button></div>}
        {loaded ? <Reader key={book.id} book={book} position={position} animate={settings.animation && !reduced} canSpread={spreadSpace}
          singlePage={settings.singlePage} onSinglePage={(singlePage) => updateSettings({ ...settings, singlePage })}
          dark={settings.dark} darkPaper={settings.dark && settings.darkPaper} onPosition={updatePosition} /> : <p className="splash" role="status">
          {libraryBlocked ? 'Schließe ältere Leseatelier-Tabs oder App-Fenster, damit die lokale Bibliothek aktualisiert werden kann.' : 'Die Bibliothek wird geöffnet …'}
        </p>}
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
