import { openDB, type DBSchema } from 'idb';

export type Chapter = { id: string; title: string; filename: string; pages: number; url?: string };
export type Book = { id: string; title: string; chapters: Chapter[]; created: number };
export type Position = { chapterId: string; page: number };
export type Settings = { dark: boolean; darkPaper: boolean; animation: boolean; singlePage: boolean };
export type DraftChapter = Chapter & { file?: File };

export const defaults: Settings = { dark: false, darkPaper: true, animation: true, singlePage: false };
export const demo: Book = {
  id: 'beispiel',
  title: 'Wanderungen im Morgenlicht',
  created: 0,
  chapters: [
    { id: 'aufbruch', title: 'Der Aufbruch', filename: 'der-aufbruch.pdf', pages: 4, url: '/beispiel/der-aufbruch.pdf' },
    { id: 'tal', title: 'Über dem Tal', filename: 'ueber-dem-tal.pdf', pages: 4, url: '/beispiel/ueber-dem-tal.pdf' },
  ],
};

interface Library extends DBSchema {
  books: { key: string; value: Book };
  files: { key: string; value: ArrayBuffer | Blob };
  positions: { key: string; value: Position };
  state: { key: 'settings' | 'selected'; value: Settings | string };
}

let connection: ReturnType<typeof openDB<Library>> | undefined;
function database() {
  return connection ??= openDB<Library>('leseatelier', 1, {
    upgrade(db) {
      db.createObjectStore('books', { keyPath: 'id' });
      db.createObjectStore('files');
      db.createObjectStore('positions');
      db.createObjectStore('state');
    },
    terminated() { connection = undefined; },
  }).catch((error: unknown) => {
    connection = undefined;
    throw error;
  });
}

export async function readLibrary() {
  const db = await database();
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

export async function saveBook(book: Book, chapters: DraftChapter[], old?: Book) {
  // WebKit can reject Blob/File writes in IndexedDB. Materialize bytes before
  // opening the transaction so it stays active for all writes.
  const contents = await Promise.all(chapters.flatMap(({ id, file }) =>
    file ? [file.arrayBuffer().then((bytes) => ({ id, bytes }))] : [],
  ));
  const tx = (await database()).transaction(['books', 'files', 'state'], 'readwrite');
  const files = tx.objectStore('files');
  await Promise.all([
    ...contents.map(({ id, bytes }) => files.put(bytes, id)),
    ...(old?.chapters ?? []).filter(({ id }) => !chapters.some((chapter) => chapter.id === id)).map(({ id }) => files.delete(id)),
    tx.objectStore('books').put(book),
    tx.objectStore('state').put(book.id, 'selected'),
    tx.done,
  ]);
}

export async function deleteBook(book: Book) {
  const tx = (await database()).transaction(['books', 'files', 'positions', 'state'], 'readwrite');
  await Promise.all([
    tx.objectStore('books').delete(book.id),
    tx.objectStore('positions').delete(book.id),
    ...book.chapters.map(({ id }) => tx.objectStore('files').delete(id)),
    tx.objectStore('state').put(demo.id, 'selected'),
    tx.done,
  ]);
}

export function resolvePosition(book: Book, candidate?: Position) {
  const index = Math.max(0, book.chapters.findIndex(({ id }) => id === candidate?.chapterId));
  const chapter = book.chapters[index];
  const page = chapter.id === candidate?.chapterId ? Math.max(1, Math.min(candidate.page, chapter.pages)) : 1;
  return { index, chapter, page, offset: book.chapters.slice(0, index).reduce((sum, item) => sum + item.pages, 0) };
}
