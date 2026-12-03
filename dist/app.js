(() => {
'use strict';

const { buildWorksheet, readWords, loadPreviewEngine } = globalThis.copybook;

const byId = id => document.getElementById(id);
const editor = byId('editor');
const wordsInput = byId('words');
const generate = byId('generate');
const preview = byId('preview');
const paper = byId('paper');
const emptyPreview = byId('empty-preview');
const error = byId('error');
const previewError = byId('preview-error');
const imageError = byId('image-error');
const downloadImage = byId('download-image');
const actions = byId('result-actions');
const previous = byId('previous');
const next = byId('next');
let pdfTask;
let pdfUrl;
let pageIndex = 1;
let pages = 0;

// Older file:// pages submitted the form to their own URL. Recover those fields.
if (location.protocol === 'file:' && location.search) {
  const saved = new URLSearchParams(location.search);
  for (const key of ['words', 'template', 'font', 'grid', 'repeat']) {
    if (saved.has(key)) editor.elements.namedItem(key).value = saved.get(key);
  }
  try {
    history.replaceState(null, '', location.pathname + location.hash);
  } catch {
    // Some browsers restrict history changes for local files.
  }
}

byId('example').addEventListener('click', () => {
  wordsInput.value = 'apple\nbanana\ngood morning\n\ninteresting\nhalf past twelve';
  editor.dispatchEvent(new Event('input'));
  wordsInput.focus();
});

const ocrButton = byId('ocr-select');
const ocrImage = byId('ocr-image');
const ocrStatus = byId('ocr-status');

function showOcrStatus(message, isError = false) {
  if (ocrStatus.textContent !== message) ocrStatus.textContent = message;
  ocrStatus.classList.toggle('is-error', isError);
}

ocrButton?.addEventListener('click', () => {
  if (location.protocol === 'file:') {
    showOcrStatus('请通过网站或本地服务打开页面，再从图片识别。', true);
    return;
  }
  ocrImage.click();
});

ocrImage?.addEventListener('change', async () => {
  const file = ocrImage.files[0];
  ocrImage.value = '';
  if (!file || ocrButton.disabled) return;

  ocrButton.disabled = true;
  showOcrStatus('正在准备英文识别…');
  try {
    const words = await globalThis.copybookOcr.recognizeWords(file, showOcrStatus);
    if (!words.length) {
      showOcrStatus('没识别到英文词条。可以换一张清晰的词单截图再试。', true);
      return;
    }
    const current = wordsInput.value;
    const separator = current && !current.endsWith('\n') ? '\n' : '';
    const combined = current + separator + words.join('\n');
    if (combined.length > wordsInput.maxLength || combined.split(/\r\n|\r|\n/).length > 300) {
      showOcrStatus('加入后会超过词单容量。请先减少输入框里的词条，再重新识别。', true);
      return;
    }
    wordsInput.value = combined;
    editor.dispatchEvent(new Event('input'));
    showOcrStatus(`已填入 ${words.length} 条，请核对拼写后预览。`);
  } catch {
    showOcrStatus('图片识别失败，请重试或换一张 JPG、PNG 图片。', true);
  } finally {
    ocrButton.disabled = false;
  }
});

editor.addEventListener('input', () => {
  byId('vocab-hint').hidden = editor.elements.template.value !== 'vocab';
  error.hidden = true;
  if (pdfUrl) byId('preview-label').textContent = '已修改，请重新预览';
  else byId('preview-label').textContent = 'A4 · ' + editor.querySelector('[name="font"]:checked').labels[0].textContent.trim();
});

async function drawPdfPage(task, number, canvas, width) {
  const pdf = await task.promise;
  const page = await pdf.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#fff' }).promise;
}

async function showPage(number) {
  pageIndex = number;
  byId('page-count').textContent = `第 ${number} / ${pages} 页`;
  previous.disabled = next.disabled = true;
  try {
    const width = Math.min(1500, Math.max(780, paper.parentElement.clientWidth * devicePixelRatio));
    await drawPdfPage(pdfTask, number, paper, width);
    emptyPreview.hidden = true;
    paper.hidden = false;
    previous.disabled = number === 1;
    next.disabled = number === pages;
  } catch {
    paper.hidden = true;
    emptyPreview.hidden = false;
    emptyPreview.querySelector('p').textContent = '可以打开 PDF 查看成品';
    previewError.hidden = false;
    previewError.textContent = '此浏览器无法显示页内预览，仍可打开或下载 PDF。';
  }
}

previous.addEventListener('click', () => showPage(pageIndex - 1));
next.addEventListener('click', () => showPage(pageIndex + 1));

downloadImage.addEventListener('click', async () => {
  const number = pageIndex;
  const canvas = document.createElement('canvas');
  downloadImage.disabled = generate.disabled = true;
  downloadImage.textContent = '正在生成…';
  imageError.hidden = true;
  try {
    await drawPdfPage(pdfTask, number, canvas, 2480);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('PNG encoding failed');
    const href = URL.createObjectURL(png);
    const link = document.createElement('a');
    link.href = href;
    link.download = `英语描红字帖-第${number}页.png`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
  } catch {
    imageError.textContent = '图片生成失败，请重试。仍可下载 A4 PDF。';
    imageError.hidden = false;
  } finally {
    canvas.width = canvas.height = 0;
    downloadImage.disabled = generate.disabled = false;
    downloadImage.textContent = '下载本页 PNG';
  }
});

editor.addEventListener('submit', event => event.preventDefault());
generate.addEventListener('click', async () => {
  error.hidden = true;
  generate.disabled = true;
  downloadImage.disabled = true;
  imageError.hidden = true;
  generate.textContent = '正在生成…';
  const data = new FormData(editor);
  const current = new URLSearchParams(data).toString();
  try {
    const result = await buildWorksheet({
      words: readWords(data.get('words')),
      template: data.get('template'),
      fontKey: data.get('font'),
      withCells: data.get('grid') === 'cells',
      repeats: Number(data.get('repeat')),
    });
    if (pdfTask) await pdfTask.destroy();
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(new Blob([result.bytes], { type: 'application/pdf' }));
    byId('open').href = byId('download').href = pdfUrl;
    pages = result.pageCount;
    previewError.hidden = true;
    actions.hidden = false;
    byId('pagination').hidden = pages < 2;
    try {
      const pdfjs = await loadPreviewEngine();
      pdfTask = pdfjs.getDocument({ data: result.bytes, isEvalSupported: false });
    } catch {
      pdfTask = undefined;
    }
    await showPage(1);
    const edited = current !== new URLSearchParams(new FormData(editor)).toString();
    byId('preview-label').textContent = edited ? '已修改，请重新预览' : `A4 · 共 ${pages} 页`;
    preview.focus({ preventScroll: true });
    if (matchMedia('(max-width: 740px)').matches) preview.scrollIntoView({ block: 'start' });
  } catch (cause) {
    error.textContent = cause.message || '生成失败，请刷新页面后重试。';
    error.hidden = false;
  } finally {
    generate.disabled = false;
    downloadImage.disabled = false;
    generate.textContent = '预览字帖';
  }
});
})();
