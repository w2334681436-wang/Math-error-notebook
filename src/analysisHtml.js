const MAX_HTML_BYTES = 2 * 1024 * 1024;
const TOO_LARGE = 'HTML 解析不能超过 2 MB';
export const ANALYSIS_HTML_HEIGHT_MESSAGE = 'math-notebook-analysis-height';

const reportDocumentHeight = `<script>
(() => {
  let pendingFrame = 0;
  let previousWidth = 0;
  let previousViewportHeight = 0;
  let previousDocumentHeight = 0;

  function report() {
    pendingFrame = 0;
    const root = document.documentElement;
    const body = document.body;
    const { innerWidth, innerHeight } = window;
    if (!innerWidth || !innerHeight) return;

    const bounds = body.getBoundingClientRect();
    const bottomMargin = parseFloat(getComputedStyle(body).marginBottom) || 0;
    const contentBottom = window.scrollY + Math.max(bounds.bottom + bottomMargin, bounds.top + body.scrollHeight);
    const overflow = root.scrollHeight > innerHeight ? root.scrollHeight : 0;
    const height = Math.ceil(Math.max(contentBottom, overflow));

    // Remember the observation even when an iframe resize is the only change.
    // An element using vh can otherwise make its parent grow again on the next callback.
    const onlyHeightChanged = innerWidth === previousWidth && innerHeight !== previousViewportHeight;
    const documentResized = height !== previousDocumentHeight;
    previousWidth = innerWidth;
    previousViewportHeight = innerHeight;
    previousDocumentHeight = height;
    if (!onlyHeightChanged && documentResized && height > 0) {
      window.parent.postMessage({ type: '${ANALYSIS_HTML_HEIGHT_MESSAGE}', height }, '*');
    }
  }

  function scheduleReport() {
    if (!pendingFrame) pendingFrame = requestAnimationFrame(report);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const observer = new ResizeObserver(scheduleReport);
    observer.observe(document.body);
    observer.observe(document.documentElement);
    new MutationObserver(scheduleReport).observe(document.body, {
      attributes: true, childList: true, characterData: true, subtree: true,
    });
    window.addEventListener('resize', scheduleReport);
    document.addEventListener('load', scheduleReport, true);
    document.addEventListener('toggle', scheduleReport, true);
    scheduleReport();
  }, { once: true });
})();
</script>`;

export function validateAnalysisHtml(source) {
  if (typeof source !== 'string' || source.includes('\0')) {
    throw new Error('HTML 解析必须是有效的文本');
  }
  if (source.length > MAX_HTML_BYTES || new TextEncoder().encode(source).length > MAX_HTML_BYTES) {
    throw new Error(TOO_LARGE);
  }
  return source.trim() ? source : '';
}

export async function readAnalysisHtmlFile(file) {
  if (!/\.html?$/i.test(file.name)) throw new Error('请选择 .html 或 .htm 文件');
  if (file.size > MAX_HTML_BYTES) throw new Error(TOO_LARGE);
  const bytes = await file.arrayBuffer();
  let source;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('请选择 UTF-8 编码的 HTML 文件');
  }
  const html = validateAnalysisHtml(source);
  if (!html) throw new Error('HTML 文件没有内容');
  return html;
}

export function buildAnalysisHtmlDocument(source) {
  // Apply the policy before any imported markup. The iframe also uses an opaque origin.
  return `<!doctype html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; media-src data: blob:">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:12px;font:16px/1.55 system-ui,sans-serif;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style>
${reportDocumentHeight}
${source}`;
}
