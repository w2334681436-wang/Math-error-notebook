import React, { useRef, useState } from 'react';
import { X, UploadCloud, ClipboardCopy, CheckCircle2, FileJson, AlertTriangle } from 'lucide-react';
import { db } from './db';
import { parseMistakePack, addMistakePack } from './mistakePack';
import { MISTAKE_AI_PROMPT } from './mistakeAiPrompt';

export default function MistakeImportDialog({ subjectId, subjectName, onClose, onImported }) {
  const inputRef = useRef(null);
  const [pack, setPack] = useState(null);
  const [fileName, setFileName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  const [replaceExistingAnalysis, setReplaceExistingAnalysis] = useState(false);
  const [replaceExistingQuestionImages, setReplaceExistingQuestionImages] = useState(false);

  const load = async (file) => {
    setError(''); setResult(null); setPack(null); setProgress(null); setFileName(file?.name || '');
    if (!file) return;
    try { setPack(await parseMistakePack(file)); }
    catch (e) { setError(e.message); }
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(MISTAKE_AI_PROMPT);
    } catch {
      // http环境下剪贴板接口可能不可用，改用传统复制方案
      const element = document.createElement('textarea');
      element.value = MISTAKE_AI_PROMPT;
      element.style.position = 'fixed';
      element.style.opacity = '0';
      document.body.appendChild(element);
      element.select();
      const ok = document.execCommand('copy');
      element.remove();
      if (!ok) { setError('复制失败，请在HTTPS地址打开应用'); return; }
    }
    setCopied(true);
  };
  const commit = async () => {
    if (!pack || busy) return;
    setBusy(true); setError(''); setProgress({ completed: 0, total: pack.items.length });
    try {
      const result = await addMistakePack(db, pack, subjectId, subjectName, { replaceExistingAnalysis, replaceExistingQuestionImages, onProgress: setProgress });
      setResult(result);
      onImported?.(result);
    } catch (e) { setError(e.message || '导入失败'); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/45 flex items-center justify-center p-3 sm:p-6" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-label="导入AI错题包" className="bg-white rounded-2xl shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto text-slate-800">
        <header className="sticky top-0 bg-white z-10 flex items-start justify-between p-5 border-b border-gray-100">
          <div>
            <h2 className="text-lg font-bold">导入错题</h2>
            <p className="text-xs text-gray-500 mt-1">新增到「{subjectName || '当前科目'}」 · 文件靠后的题显示在列表上方</p>
          </div>
          <button type="button" onClick={onClose} aria-label="关闭" className="p-2 rounded-lg hover:bg-gray-100"><X size={20}/></button>
        </header>
        <div className="p-5 space-y-5">
          <section>
            <h3 className="text-sm font-bold mb-2 flex gap-2 items-center"><FileJson size={16}/> ① 选择文件</h3>
            <input ref={inputRef} type="file" accept=".merror,.json,application/json" className="hidden" onChange={e => { load(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" onClick={() => inputRef.current?.click()}
              className="w-full flex items-center justify-center gap-2 rounded-xl p-4 border-2 border-dashed border-blue-200 bg-blue-50/40 text-blue-700 hover:bg-blue-50 text-sm font-bold">
              <UploadCloud size={20}/> {fileName || '点击选择 .merror / .json 错题包'}
            </button>
            <p className="text-xs text-gray-500 mt-2">支持文字题干、Markdown、LaTeX、每题多张原题截图（包括跨页）、表格和图解。重新导入时：原题已被彻底删除则新增；原题仍在其他轮次则重新创建第一轮成员，原有编辑与复盘不变。文件最后一题显示在列表最上方；最多120题/24MB。</p>
          </section>
          {pack && (
            <div className="border border-blue-100 bg-blue-50/40 rounded-xl p-3 text-sm">
              <p className="font-bold mb-1">校验完成：{pack.items.length}道 · 题目图片 {pack.items.reduce((n, item) => n + Object.keys(item.questionAssets || {}).length, 0)} 张</p>
              <p className="text-xs text-blue-700">预计列表从上到下（最后导入的题排最前）：</p>
              <p className="text-xs text-gray-500">文件学科：{pack.subject || '未指定'} · 导入学科：{subjectName || '当前'}</p>
              <ol className="max-h-32 overflow-y-auto list-decimal pl-5 text-xs mt-2 space-y-1">
                {[...pack.items].reverse().map(item => <li key={item.sourceId}>{item.title}（题图 {Object.keys(item.questionAssets || {}).length} 张）</li>)}
              </ol>
              {!result && <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-slate-700 cursor-pointer">
                <input type="checkbox" checked={replaceExistingAnalysis} onChange={e => setReplaceExistingAnalysis(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600" />
                <span><strong>更新同题已有的 AI 解析</strong>（修复旧版公式或更新讲解）。勾选后替换解析文字和图解。文件含 HTML 解析字段时也会更新 HTML。个人复盘、题目截图和复习记录会保留。</span>
              </label>}
              {!result && <label className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-slate-700 cursor-pointer">
                <input type="checkbox" checked={replaceExistingQuestionImages} onChange={e => setReplaceExistingQuestionImages(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-blue-600" />
                <span><strong>更新同题题目截图及题干</strong>（修复旧版截断、跨页题图）。仅勾选时才用文件里的全部题目图片和题干替换现有版本；未勾选时保留已有题图。个人复盘、掌握状态及答题历史不受影响。</span>
              </label>}
              {!result && <button type="button" onClick={commit} disabled={busy}
                className="w-full mt-3 py-2.5 rounded-lg bg-blue-600 text-white font-bold disabled:opacity-60">
                {busy ? `正在导入 ${progress?.completed || 0}/${pack.items.length}…` : '确认导入 / 重新加入第一轮'}
              </button>}
            </div>
          )}
          {busy && progress && (
            <div role="status" aria-live="polite" className="text-xs text-blue-700 rounded-lg bg-blue-50 p-2">
              已完成 {progress.completed}/{progress.total} 道。逐题保存，若中断可重新导入同一个文件继续。
              <div className="h-1.5 mt-2 bg-blue-100 rounded-full overflow-hidden"><div className="h-full bg-blue-600" style={{ width: `${progress.total ? 100 * progress.completed / progress.total : 0}%` }} /></div>
            </div>
          )}
          {result && <p role="status" className="text-sm flex gap-2 items-center text-green-700 bg-green-50 rounded-xl p-3">
            <CheckCircle2 size={18}/> 新导入 {result.added} 道，重新加入第一轮 {result.restored} 道，原本就在列表中 {result.reordered} 道，补齐原题截图 {result.thumbnailsAdded} 道，替换旧题截图 {result.questionImagesUpdated || 0} 道，更新已有解析 {result.analysisUpdated || 0} 道。个人复盘与练习记录均保留。
          </p>}
          {error && <div role="alert" className="text-sm text-red-700 bg-red-50 rounded-xl p-3 flex items-start gap-2"><AlertTriangle size={18} className="shrink-0"/>{error}</div>}
          <section className="border-t border-gray-100 pt-4">
            <h3 className="text-sm font-bold mb-2 flex gap-2 items-center"><ClipboardCopy size={16}/> ② 复制 AI 提示词</h3>
            <p className="text-sm text-gray-600 leading-relaxed mb-3">把提示词发给 AI，再提供题目、手写过程或讲解内容，AI 就能生成相同格式的批量错题包。每题单独一条，答案解析初始隐藏。</p>
            <button type="button" onClick={copyPrompt} className="w-full py-3 rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 font-bold text-sm flex items-center justify-center gap-2">
              <ClipboardCopy size={17}/>{copied ? '已复制 AI 提示词' : '复制 AI 生成错题文件提示词'}
            </button>
          </section>
        </div>
      </section>
    </div>
  );
}
