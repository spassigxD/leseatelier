import { openDB, type DBSchema } from 'idb';

export type Chapter = { id: string; title: string; filename: string; pages: number; url?: string };
export type Book = { id: string; title: string; chapters: Chapter[]; created: number };
export type Position = { chapterId: string; page: number };
export type Settings = { dark: boolean; darkPaper: boolean; animation: boolean; singlePage: boolean };
export type DraftChapter = Chapter & { file?: File };
export type HighlightRect = { x: number; y: number; width: number; height: number };
export type Highlight = { id: string; quote: string; rects: HighlightRect[] };
type AnnotationContent = { note: string; highlights: Highlight[] };
export type PageAnnotations = Position & AnnotationContent & { bookId: string };
export const noAnnotations: AnnotationContent = { note: '', highlights: [] };
export const pageKey = ({ chapterId, page }: Position) => `${chapterId}:${page}`;

export const defaults: Settings = { dark: false, darkPaper: true, animation: true, singlePage: false };
export const demo: Book = {
  id: 'beispiel',
  title: 'Wanderungen im Morgenlicht',
  created: 0,
  chapters: [
    { id: 'aufbruch', title: 'Der Aufbruch', filename: 'der-aufbruch.pdf', pages: 4, url: `${import.meta.env.BASE_URL}beispiel/der-aufbruch.pdf` },
    { id: 'tal', title: 'Über dem Tal', filename: 'ueber-dem-tal.pdf', pages: 4, url: `${import.meta.env.BASE_URL}beispiel/ueber-dem-tal.pdf` },
  ],
};

interface Library extends DBSchema {
  books: { key: string; value: Book };
  files: { key: string; value: ArrayBuffer | Blob };
  positions: { key: string; value: Position };
  state: { key: 'settings' | 'selected'; value: Settings | string };
  annotations: { key: [string, string, number]; value: PageAnnotations; indexes: { book: string } };
}

let connection: ReturnType<typeof openDB<Library>> | undefined;
function database(onBlocked?: () => void) {
  return connection ??= openDB<Library>('leseatelier', 2, {
    upgrade(db, oldVersion) {
      if (oldVersion < 1) {
        db.createObjectStore('books', { keyPath: 'id' });
        db.createObjectStore('files');
        db.createObjectStore('positions');
        db.createObjectStore('state');
      }
      if (oldVersion < 2) {
        db.createObjectStore('annotations', { keyPath: ['bookId', 'chapterId', 'page'] }).createIndex('book', 'bookId');
      }
    },
    blocked() { onBlocked?.(); },
    blocking(_currentVersion, _blockedVersion, event) {
      (event.target as IDBDatabase).close();
      connection = undefined;
    },
    terminated() { connection = undefined; },
  }).catch((error: unknown) => {
    connection = undefined;
    throw error;
  });
}

export async function readLibrary(onBlocked?: () => void) {
  const db = await database(onBlocked);
  const tx = db.transaction(['books', 'positions', 'state']);
  const [books, keys, values, selected, stored] = await Promise.all([
    tx.objectStore('books').getAll(),
    tx.objectStore('positions').getAllKeys(),
    tx.objectStore('positions').getAll(),
    tx.objectStore('state').get('selected'),
    tx.objectStore('state').get('settings'),
    tx.done,
  ]);
  return {
    books: books.sort((a, b) => b.created - a.created),
    positions: Object.fromEntries(keys.map((key, index) => [key, values[index]])) as Record<string, Position>,
    selected: typeof selected === 'string' ? selected : demo.id,
    settings: { ...defaults, ...(typeof stored === 'object' ? stored : {}) },
  };
}

export async function readFile(id: string) { return (await database()).get('files', id); }
export async function putPosition(id: string, position: Position) { await (await database()).put('positions', position, id); }
export async function putSettings(settings: Settings) { await (await database()).put('state', settings, 'settings'); }
export async function putSelected(id: string) { await (await database()).put('state', id, 'selected'); }

export async function readAnnotations(bookId: string) {
  return (await database()).getAllFromIndex('annotations', 'book', bookId);
}

export async function changeAnnotations(bookId: string, position: Position, change: (previous: AnnotationContent) => AnnotationContent) {
  const tx = (await database()).transaction('annotations', 'readwrite');
  const key: Library['annotations']['key'] = [bookId, position.chapterId, position.page];
  const entry: PageAnnotations = { ...change(await tx.store.get(key) ?? noAnnotations), bookId, ...position };
  await Promise.all([entry.note || entry.highlights.length ? tx.store.put(entry) : tx.store.delete(key), tx.done]);
  return entry;
}

export async function saveBook(book: Book, chapters: DraftChapter[], old?: Book) {
  // WebKit can reject Blob/File writes in IndexedDB. Materialize bytes before
  // opening the transaction so it stays active for all writes.
  const contents = await Promise.all(chapters.flatMap(({ id, file }) =>
    file ? [file.arrayBuffer().then((bytes) => ({ id, bytes }))] : [],
  ));
  const tx = (await database()).transaction(['books', 'files', 'state', 'annotations'], 'readwrite');
  const files = tx.objectStore('files');
  const removed = (old?.chapters ?? []).filter(({ id }) => !chapters.some((chapter) => chapter.id === id));
  const annotations = tx.objectStore('annotations');
  const keys = removed.length ? await annotations.index('book').getAllKeys(book.id) : [];
  await Promise.all([
    ...contents.map(({ id, bytes }) => files.put(bytes, id)),
    ...removed.map(({ id }) => files.delete(id)),
    ...keys.filter(([, chapterId]) => removed.some(({ id }) => id === chapterId)).map((key) => annotations.delete(key)),
    tx.objectStore('books').put(book),
    tx.objectStore('state').put(book.id, 'selected'),
    tx.done,
  ]);
}

export async function deleteBook(book: Book) {
  const tx = (await database()).transaction(['books', 'files', 'positions', 'state', 'annotations'], 'readwrite');
  const annotations = tx.objectStore('annotations');
  const keys = await annotations.index('book').getAllKeys(book.id);
  await Promise.all([
    tx.objectStore('books').delete(book.id),
    tx.objectStore('positions').delete(book.id),
    ...book.chapters.map(({ id }) => tx.objectStore('files').delete(id)),
    ...keys.map((key) => annotations.delete(key)),
    tx.objectStore('state').put(demo.id, 'selected'),
    tx.done,
  ]);
}

export function chapterPageCount(chapter: Chapter) {
  return Number.isSafeInteger(chapter.pages) && chapter.pages > 0 ? chapter.pages : 0;
}

export function resolvePosition(book: Book, candidate?: Position) {
  const index = Math.max(0, book.chapters.findIndex(({ id }) => id === candidate?.chapterId));
  const chapter = book.chapters[index];
  const count = chapterPageCount(chapter);
  const page = chapter.id === candidate?.chapterId && Number.isSafeInteger(candidate.page)
    ? Math.max(1, Math.min(candidate.page, count || candidate.page)) : 1;
  return { index, chapter, page, offset: book.chapters.slice(0, index).reduce((sum, item) => sum + chapterPageCount(item), 0) };
}
