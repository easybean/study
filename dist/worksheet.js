(() => {
'use strict';

const assetRoot = new URL('.', document.currentScript.src);
const isLocalFile = assetRoot.protocol === 'file:';
let offlineAssets;

function loadOfflineAssets() {
  if (!offlineAssets) {
    offlineAssets = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('vendor/offline-assets.js', assetRoot).href;
      script.onload = () => resolve(globalThis.copybookOfflineAssets);
      script.onerror = () => reject(new Error('找不到离线字帖资源'));
      document.head.append(script);
    }).catch(error => {
      offlineAssets = undefined;
      throw error;
    });
  }
  return offlineAssets;
}

function decodeBase64(encoded) {
  return Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
}

let previewEngine;
function loadPreviewEngine() {
  if (!previewEngine) {
    previewEngine = (async () => {
      if (isLocalFile) {
        const { pdf, worker } = await loadOfflineAssets();
        const moduleUrl = URL.createObjectURL(new Blob([decodeBase64(pdf)], { type: 'text/javascript' }));
        try {
          const engine = await import(moduleUrl);
          engine.GlobalWorkerOptions.workerSrc = URL.createObjectURL(
            new Blob([decodeBase64(worker)], { type: 'text/javascript' })
          );
          return engine;
        } finally {
          URL.revokeObjectURL(moduleUrl);
        }
      }
      const engine = await import(new URL('vendor/pdf.min.mjs', assetRoot).href);
      engine.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', assetRoot).href;
      return engine;
    })().catch(error => {
      previewEngine = undefined;
      throw error;
    });
  }
  return previewEngine;
}

// Coordinates use PDF points.
const mm = 72 / 25.4;
const pageWidth = 210 * mm;
const pageHeight = 297 * mm;
const left = 12 * mm;
const contentWidth = pageWidth - 2 * left;
const bottom = 12 * mm;
const headerSpace = (pageHeight - 14 * mm - bottom) / 26;
const top = pageHeight - 14 * mm - headerSpace;
const gridHeight = headerSpace - 0.6 * mm;
const zone = gridHeight / 3;
const rowStep = gridHeight + 5 * mm;
const vocabularyRowStep = gridHeight + 6 * mm;
const rowsPerPage = 1 + Math.floor((top - bottom - gridHeight) / rowStep);
const vocabularyRowsPerPage = 1 + Math.floor((top - bottom - gridHeight) / vocabularyRowStep);
const fonts = {
  hengshui: { label: '衡水体', filename: 'hengshuiti-fixed.ttf', pdfName: 'HengShui', xHeight: 0.46 },
  wys: { label: 'WYS 手写体', filename: 'WYSSampleTracing-Regular.ttf',
    pdfName: 'WYSSampleTracing-Regular', xHeight: 0.328, kern: true },
};
const defaultCell = 5.5 * mm;
const defaultColumns = Math.floor(contentWidth / defaultCell);
const wordGap = 4 * mm;
const lines = [
  { offset: 2, color: [0.44, 0.69, 0.46], thickness: 0.5 },
  { offset: 1, color: [0.44, 0.69, 0.46], thickness: 0.5 },
  { offset: 0, color: [0.71, 0.22, 0.25], thickness: 0.75 },
  { offset: -1, color: [0.44, 0.69, 0.46], thickness: 0.5 },
];

function readWords(input) {
  const rawLines = input.split(/\r\n|\r|\n/);
  if (rawLines.at(-1) === '') rawLines.pop();
  const words = rawLines.map(line => line.trim());
  if (!words.some(Boolean)) throw new Error('请先输入至少一个英文单词或短语。');
  if (words.length > 300) throw new Error('一次最多可输入 300 行，请分批生成。');
  return words;
}

let dictionary;
function loadDictionary() {
  if (!dictionary) {
    dictionary = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('vocabulary/words.js', assetRoot).href;
      script.onload = () => resolve(new Map(globalThis.copybookVocabulary));
      script.onerror = () => reject(new Error('词库加载失败，请刷新页面后重试。'));
      document.head.append(script);
    }).catch(error => {
      dictionary = undefined;
      throw error;
    });
  }
  return dictionary;
}

function wordCharacters(word, index, supported, fontLabel) {
  const characters = Array.from(word);
  const bad = characters.find(ch => !supported.has(ch.codePointAt(0)));
  if (bad) throw new Error(`第 ${index + 1} 行有 ${fontLabel} 不支持的字符「${bad}」。请修正后重试。`);
  return characters;
}

function appendBlock(pages, rows, capacity = rowsPerPage) {
  let page = pages.at(-1);
  if (page.length + rows.length > capacity) {
    page = [];
    pages.push(page);
  }
  page.push(...rows);
}

function shapeWord(word, font, kerningFont) {
  if (!kerningFont || !word) {
    return { width: font.widthOfTextAtSize(word, 1), parts: [{ text: word, x: 0 }] };
  }
  // pdf-lib embeds the glyphs but drawText doesn't apply pair positioning.
  const { glyphs, positions } = kerningFont.layout(word);
  const characters = Array.from(word);
  const units = kerningFont.unitsPerEm;
  const parts = [];
  let advance = 0;
  let start = 0;
  let startX = 0;
  for (let i = 0; i < positions.length; i++) {
    advance += positions[i].xAdvance;
    if (positions[i].xAdvance !== glyphs[i].advanceWidth || i === positions.length - 1) {
      parts.push({ text: characters.slice(start, i + 1).join(''), x: startX / units });
      start = i + 1;
      startX = advance;
    }
  }
  return { width: advance / units, parts };
}

function layout(words, font, fontSize, { withCells, repeats, fontLabel, kerningFont }) {
  const supported = new Set(font.getCharacterSet());
  const pages = [[]];
  for (const [index, word] of words.entries()) {
    const characters = wordCharacters(word, index, supported, fontLabel);

    const count = characters.length;
    const columns = count > defaultColumns ? count + 1 : defaultColumns;
    const cell = count > defaultColumns ? contentWidth / columns : defaultCell;
    const width = cell * columns;
    const run = shapeWord(word, font, withCells ? undefined : kerningFont);
    const wordWidth = run.width * fontSize;
    if (wordWidth > width) throw new Error(`第 ${index + 1} 行太长，请拆成较短的短语。`);

    const rows = [];
    if (word) {
      const capacity = withCells
        ? Math.floor(columns / count)
        : Math.max(1, Math.floor((width + wordGap) / (wordWidth + wordGap)));
      for (let start = 0; start <= repeats; start += capacity) {
        const copies = Math.min(capacity, repeats + 1 - start);
        rows.push({ characters, run, wordWidth, columns, cell, copies, start });
      }
    }
    if (!word || (withCells && count >= 10)) {
      rows.push({ characters, columns, cell, copies: 0 });
    }

    appendBlock(pages, rows);
  }
  return pages;
}

function drawRow(page, row, rowTop, font, fontSize, withCells, rgb, xStart = left) {
  const baseline = rowTop - 2 * zone;
  const right = xStart + row.columns * row.cell;
  const count = row.characters.length;
  if (withCells) {
    for (let i = 0; i <= row.columns; i++) {
      const x = xStart + i * row.cell;
      const divider = i === 0 || i === row.columns || (count > 0 && i % count === 0);
      page.drawLine({
        start: { x, y: baseline + 2 * zone },
        end: { x, y: baseline - zone },
        color: divider ? rgb(0.36, 0.64, 0.38) : rgb(0.58, 0.77, 0.60),
        thickness: divider ? 0.7 : 0.35,
      });
    }
  }
  for (const { offset, color, thickness } of lines) {
    const y = baseline + offset * zone;
    page.drawLine({ start: { x: xStart, y }, end: { x: right, y }, color: rgb(...color), thickness });
  }
  for (let copy = 0; copy < row.copies; copy++) {
    const isModel = row.start + copy === 0;
    const style = {
      y: baseline, font, size: fontSize,
      color: isModel ? rgb(0.10, 0.10, 0.10) : rgb(0.88, 0.08, 0.08),
      opacity: isModel ? 1 : 0.30,
    };
    if (!withCells) {
      const origin = xStart + copy * (row.wordWidth + wordGap);
      for (const part of row.run.parts) {
        page.drawText(part.text, { ...style, x: origin + part.x * fontSize });
      }
      continue;
    }
    row.characters.forEach((ch, i) => {
      if (ch === ' ') return;
      const unscaledWidth = font.widthOfTextAtSize(ch, fontSize);
      const size = unscaledWidth > row.cell ? fontSize * (row.cell - 1) / unscaledWidth : fontSize;
      const charWidth = font.widthOfTextAtSize(ch, size);
      const x = xStart + (copy * count + i) * row.cell + (row.cell - charWidth) / 2;
      page.drawText(ch, { ...style, x, size });
    });
  }
}

const cardWidth = 44 * mm;
const practiceX = left + cardWidth + 4 * mm;
const practiceWidth = defaultColumns * defaultCell - (practiceX - left);

function layoutVocabulary(words, font, fontSize, { withCells, repeats, fontLabel, kerningFont }, entries) {
  const supported = new Set(font.getCharacterSet());
  const pages = [[]];
  const columns = Math.floor(practiceWidth / defaultCell);
  for (const [index, word] of words.entries()) {
    const characters = wordCharacters(word, index, supported, fontLabel);
    if (!word) {
      appendBlock(pages, [{ characters, columns: defaultColumns, cell: defaultCell, copies: 0 }], vocabularyRowsPerPage);
      continue;
    }
    const modelRun = shapeWord(word, font, kerningFont);
    const traceRun = withCells ? shapeWord(word, font) : modelRun;
    const wordWidth = traceRun.width * fontSize;
    const cellCount = Math.max(columns, characters.length);
    const cell = practiceWidth / cellCount;
    const widestChar = Math.max(...characters.map(ch => font.widthOfTextAtSize(ch, fontSize)));
    const traceSize = fontSize * Math.min(1, withCells ? cell / widestChar : practiceWidth / (wordWidth + 2));
    const traceWidth = traceRun.width * traceSize;
    const capacity = withCells
      ? Math.floor(cellCount / characters.length)
      : Math.max(1, Math.floor((practiceWidth + wordGap) / (traceWidth + wordGap)));
    const lookup = word.replaceAll('’', "'").replace(/\s+/g, ' ');
    const notes = entries.get(lookup) ?? entries.get(lookup.toLowerCase());
    const count = Math.max(notes ? 2 : 1, Math.ceil(repeats / capacity));
    const rows = Array.from({ length: count }, (_, i) => ({
      characters, run: traceRun, wordWidth: traceWidth, columns: cellCount, cell, x: practiceX,
      size: traceSize, copies: Math.max(0, Math.min(capacity, repeats - i * capacity)), start: 1,
    }));
    const modelSize = Math.min(fontSize, (cardWidth - 2) / modelRun.width);
    rows[0].model = {
      run: modelRun, characters, wordWidth: modelRun.width * modelSize,
      columns: 1, cell: cardWidth, copies: 1, start: 0, size: modelSize,
    };
    if (notes) rows[1].notes = notes;
    appendBlock(pages, rows, vocabularyRowsPerPage);
  }
  return pages;
}

async function drawNotes(pdf, page, notes, rowTop) {
  const scale = 4;
  const height = 21;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(cardWidth * scale);
  canvas.height = height * scale;
  const context = canvas.getContext('2d');
  context.scale(scale, scale);
  context.font = '10px Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Arial Unicode MS", sans-serif';
  context.fillStyle = '#39473f';
  const [ipa, meaning] = notes;
  if (ipa) context.fillText('/' + ipa + '/', 1, 9, cardWidth - 3);
  if (meaning) context.fillText(meaning, 1, ipa ? 19 : 10, cardWidth - 3);
  const image = await pdf.embedPng(canvas.toDataURL('image/png'));
  page.drawImage(image, { x: left, y: rowTop - height - 1, width: cardWidth, height });
}

function drawHeader(page, font, rgb) {
  const size = 16;
  const y = top + 6 * mm;
  const color = rgb(0.2, 0.2, 0.2);
  const fields = [
    { label: 'Name:', x: left, lineLength: 53 * mm },
    { label: 'Date:', x: left + contentWidth / 2, lineLength: 42 * mm },
  ];
  for (const { label, x, lineLength } of fields) {
    page.drawText(label, { x, y, font, size, color });
    const lineX = x + font.widthOfTextAtSize(label, size) + 2 * mm;
    page.drawLine({
      start: { x: lineX, y: y - 1 },
      end: { x: lineX + lineLength, y: y - 1 },
      thickness: 0.7, color,
    });
  }
}

const fontBytes = new Map();
async function loadFont(fontKey, filename) {
  if (!fontBytes.has(fontKey)) {
    if (isLocalFile) {
      const assets = await loadOfflineAssets();
      fontBytes.set(fontKey, decodeBase64(assets.fonts[fontKey]));
    } else {
      const response = await fetch(new URL('fonts/' + filename, assetRoot));
      if (!response.ok) throw new Error('字体文件无法读取');
      fontBytes.set(fontKey, await response.arrayBuffer());
    }
  }
  return fontBytes.get(fontKey);
}

async function buildWorksheet({ words, withCells, repeats, template, fontKey = 'hengshui' }) {
  const choice = fonts[fontKey];
  if (!choice) throw new Error('请选择书写字体。');
  const fontSize = zone / choice.xHeight;
  const { PDFDocument, rgb } = globalThis.PDFLib;
  const pdf = await PDFDocument.create();
  let font;
  let kerningFont;
  try {
    pdf.registerFontkit(globalThis.fontkit);
    const data = await loadFont(fontKey, choice.filename);
    font = await pdf.embedFont(data, { customName: choice.pdfName });
    if (choice.kern) kerningFont = globalThis.fontkit.create(data);
  } catch (cause) {
    throw new Error(`${choice.label}加载失败，请刷新页面后重试。`, { cause });
  }

  const settings = { withCells, repeats, fontLabel: choice.label, kerningFont };
  const vocabulary = template === 'vocab';
  const paper = vocabulary
    ? layoutVocabulary(words, font, fontSize, settings, await loadDictionary())
    : layout(words, font, fontSize, settings);
  pdf.setTitle('英语描红字帖');
  for (const [pageIndex, rows] of paper.entries()) {
    const page = pdf.addPage([pageWidth, pageHeight]);
    drawHeader(page, font, rgb);
    for (const [index, row] of rows.entries()) {
      const rowTop = top - index * (vocabulary ? vocabularyRowStep : rowStep);
      drawRow(page, row, rowTop, font, row.size ?? fontSize, withCells, rgb, row.x);
      if (row.model) drawRow(page, row.model, rowTop, font, row.model.size, false, rgb);
      if (row.notes) await drawNotes(pdf, page, row.notes, rowTop);
    }
    if (paper.length > 1) {
      const label = `Page ${pageIndex + 1}/${paper.length}`;
      const size = 10;
      page.drawText(label, {
        x: (pageWidth - font.widthOfTextAtSize(label, size)) / 2,
        y: 7 * mm,
        font, size, color: rgb(0.36, 0.36, 0.36),
      });
    }
  }
  return { bytes: await pdf.save(), pageCount: paper.length };
}

globalThis.copybook = { buildWorksheet, readWords, loadPreviewEngine };
})();
