import { getDocument, GlobalWorkerOptions, PasswordResponses, type PDFDocumentLoadingTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { readFile, type Chapter } from './storage';

GlobalWorkerOptions.workerSrc = worker;

const pdfAssets = new URL(`${import.meta.env.BASE_URL}pdfjs/`, window.location.origin);
const options = {
  cMapUrl: new URL('cmaps/', pdfAssets).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('standard_fonts/', pdfAssets).href,
  wasmUrl: new URL('wasm/', pdfAssets).href,
  iccUrl: new URL('iccs/', pdfAssets).href,
  enableXfa: false,
};

function open(source: { url: string } | { data: Uint8Array }) {
  // Use only supplied bytes or the fixed, same-origin sample URLs. No document actions run.
  return getDocument({ ...options, ...source });
}

export async function inspectPdf(file: File) {
  const header = await file.slice(0, 1024).text();
  if (!header.includes('%PDF-')) throw new Error('Das ist keine PDF-Datei.');
  const task = open({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise;
    if (doc.numPages < 1) throw new Error('Die Datei enthält keine Seiten.');
    await doc.getPage(1);
    return doc.numPages;
  } catch (error) {
    if (error instanceof Error && (error.name === 'PasswordException' || ('code' in error && error.code === PasswordResponses.NEED_PASSWORD))) {
      throw new Error('Die PDF ist passwortgeschützt. Bitte wähle eine entsperrte Kopie.');
    }
    throw new Error('Diese PDF konnte nicht gelesen werden. Sie ist möglicherweise beschädigt.');
  } finally {
    await task.destroy().catch(() => undefined);
  }
}

export class PdfShelf {
  private documents = new Map<string, { task?: PDFDocumentLoadingTask; ready: ReturnType<PdfShelf['load']> }>();

  private async load(chapter: Chapter, prepared: (task: PDFDocumentLoadingTask) => boolean) {
    let task: PDFDocumentLoadingTask;
    if (chapter.url) {
      task = open({ url: chapter.url });
    } else {
      const file = await readFile(chapter.id);
      if (!file) throw new Error('Die gespeicherte PDF-Datei fehlt.');
      task = open({ data: new Uint8Array(file instanceof Blob ? await file.arrayBuffer() : file) });
    }
    if (!prepared(task)) {
      // An unmounted reader may no longer need this document.
      void task.promise.catch(() => undefined);
      await task.destroy();
      throw new Error('Datei nicht mehr geöffnet.');
    }
    return task.promise;
  }

  get(chapter: Chapter) {
    const current = this.documents.get(chapter.id);
    if (current) return current.ready;
    const entry: { task?: PDFDocumentLoadingTask; ready: ReturnType<PdfShelf['load']> } = {
      ready: Promise.resolve().then(() => this.load(chapter, (task) => {
        entry.task = task;
        return this.documents.get(chapter.id) === entry;
      })),
    };
    this.documents.set(chapter.id, entry);
    return entry.ready;
  }

  retain(ids: string[]) {
    for (const [id, entry] of this.documents) {
      if (!ids.includes(id)) {
        this.documents.delete(id);
        void entry.task?.destroy().catch(() => undefined);
      }
    }
  }
}
