const MAX_HTML_BYTES = 2 * 1024 * 1024;
const TOO_LARGE = 'HTML 解析不能超过 2 MB';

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
${source}`;
}
