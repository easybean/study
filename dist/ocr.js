(() => {
'use strict';

const assets = new URL('vendor/ocr/v7/', document.currentScript.src);
const partOfSpeech = String.raw`(?:n|v|adj|adv|pron|prep|conj|det|interj|modal|aux|pl|num|phr|abbr)`;
const posGroup = new RegExp(String.raw`^(.+?)\s*\(\s*${partOfSpeech}\.?(?:\s*[/&,]\s*${partOfSpeech}\.?)*\s*\)`, 'i');
const entry = /^[a-z][a-z.'-]*(?: +[a-z][a-z.'-]*)*$/i;

function extractWords(text) {
  const lines = text.normalize('NFKC').replace(/[‘’]/g, "'").split(/\r?\n/)
    .map(line => line.trim().replace(/^(?:\(?\d{1,3}[.)、:]\s*|\d{1,3}\s+)/, ''))
    .filter(Boolean);
  const annotated = lines.map(line => line.match(posGroup)?.[1].trim())
    .filter(value => value && entry.test(value));
  // Dictionary pages mark entries with POS. That separates them from examples
  // and from Chinese explanations misread by the English model.
  if (annotated.length >= 2) return annotated;

  return lines.flatMap(line => {
    if (/\.pdf$/i.test(line) || /^(?:unit|lesson)\s+\d/i.test(line)) return [];
    const headword = line.match(posGroup)?.[1].trim();
    if (headword && entry.test(headword)) return [headword];
    return line.replace(/^[•·●◦*+«-]\s*/, '').split(/[;,]/)
      .map(value => value.split(/[\p{Script=Han}\[(]/u, 1)[0].trim().replace(/\s+/g, ' '))
      .filter(value => entry.test(value));
  });
}

let engine;
function loadEngine() {
  if (!engine) {
    engine = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('tesseract.min.js', assets).href;
      script.onload = () => globalThis.Tesseract ? resolve(globalThis.Tesseract) : reject();
      script.onerror = reject;
      document.head.append(script);
    }).catch(error => {
      engine = undefined;
      throw error;
    });
  }
  return engine;
}

async function prepareImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    // Enlarge small screenshots so OCR can resolve short spaces in phrases.
    const scale = Math.min(width < 900 ? 2 : 1, Math.sqrt(6_000_000 / (width * height)));
    if (scale === 1) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function recognizeWords(file, onStatus) {
  const image = await prepareImage(file);
  const tesseract = await loadEngine();
  let worker;
  let abandoned = false;
  let timeout;
  try {
    worker = await new Promise((resolve, reject) => {
      timeout = setTimeout(() => {
        abandoned = true;
        reject(new Error('OCR worker initialization timed out'));
      }, 45_000);
      tesseract.createWorker('eng', tesseract.OEM.LSTM_ONLY, {
        workerPath: new URL('worker.min.js', assets).href,
        corePath: new URL('tesseract-core-lstm.wasm.js', assets).href,
        langPath: assets.href,
        workerBlobURL: false,
        logger: ({ status, progress }) => {
          if (status === 'recognizing text') {
            onStatus(`正在识别… ${Math.floor(progress * 10) * 10}%`);
          }
        },
        errorHandler: error => {
          abandoned = true;
          reject(error);
        },
      }).then(instance => abandoned ? instance.terminate() : resolve(instance), reject);
    });
    clearTimeout(timeout);
    await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.AUTO });
    // A single text block is a useful fallback for short, tightly cropped word lists.
    const { data } = await worker.recognize(image);
    let words = extractWords(data.text);
    if (!words.length) {
      await worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.SINGLE_BLOCK });
      words = extractWords((await worker.recognize(image)).data.text);
    }
    return words;
  } finally {
    clearTimeout(timeout);
    if (worker) await worker.terminate();
    if (image instanceof HTMLCanvasElement) image.width = image.height = 0;
  }
}

globalThis.copybookOcr = { recognizeWords };
})();
