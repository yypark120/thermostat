// Browser-side parsers for syllabus files. pdf.js is loaded only when a PDF needs reading.
import { docxToText, pdfToText } from './text.js';

let pdfjsPromise;
function loadPdfjs() {
  pdfjsPromise ??= import('./vendor/pdfjs/pdf.min.mjs').then((pdfjs) => {
    pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');
    return pdfjs;
  });
  return pdfjsPromise;
}

export const parsers = {
  pdf: async (bytes) => pdfToText(await loadPdfjs(), bytes),
  docx: (bytes) => docxToText(bytes),
};
