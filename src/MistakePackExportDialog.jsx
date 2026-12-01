import React, { useLayoutEffect, useRef, useState } from 'react';
import { Download, Search, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { buildMistakePackDownload } from './mistakePackExport';
import { normalizeSearchText } from './searchIndex';

const PAGE_SIZE = 60;

export default function MistakePackExportDialog({ subjectId, subjectName, onClose }) {
  const dialogRef = useRef(null);
  const replacementImages = useRef(new Map());
  const [keyword, setKeyword] = useState('');
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState(new Set());
  const [rangeMode, setRangeMode] = useState(false);
  const [rangeStartId, setRangeStartId] = useState(null);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [imageIssue, setImageIssue] = useState(null);
  const [downloadName, setDownloadName] = useState('');
  const result = useLiveQuery(async () => {
    try {
      const cards = await db.mistakeCards.where('[subjectId+createdAtMs]')
        .between([subjectId, 0], [subjectId, Number.MAX_SAFE_INTEGER], true, true)
        .reverse().toArray();
      return { cards };
    } catch (error) {
      return { cards: [], error: `加载错题失败：${error.message}` };
    }
  }, [subjectId]);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const terms = normalizeSearchText(keyword).split(' ').filter(Boolean);
  const matches = (result?.cards || []).filter(card => terms.every(term => (card.searchText || '').includes(term)));
  const busy = progress !== null;
  const unselected = matches.filter(card => !selected.has(card.id));
  const rangeStartIndex = rangeStartId === null ? -1 : matches.findIndex(card => card.id === rangeStartId);

  const updateSelection = (ids, checked) => {
    setError('');
    setDownloadName('');
    setSelected(previous => {
      const next = new Set(previous);
      for (const id of ids) {
        if (!checked) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  };

  const selectCard = (id, index, checked) => {
    if (!rangeMode) {
      updateSelection([id], checked);
      return;
    }
    if (rangeStartIndex === -1) {
      updateSelection([id], true);
      setRangeStartId(id);
      return;
    }

    const first = Math.min(rangeStartIndex, index);
    const last = Math.max(rangeStartIndex, index);
    const ids = matches.slice(first, last + 1).map(card => card.id);
    updateSelection(ids, true);
    setRangeStartId(null);
  };

  const download = async (replacement) => {
    if (!selected.size || busy) return;
    // Import shows the last item first. Keep the export list order on re-import.
    const ids = result.cards.filter(card => selected.has(card.id)).map(card => card.id).reverse();
    if (ids.length !== selected.size) {
      setImageIssue(null);
      setError('部分已选错题已从列表移除，请清空选择后重新勾选。');
      return;
    }
    if (replacement && imageIssue) replacementImages.current.set(imageIssue.assetKey, replacement);
    setProgress(0);
    setImageIssue(null);
    setError('');
    setDownloadName('');
    try {
      const { file, count } = await buildMistakePackDownload(db, {
        subjectId, subjectName, ids, onProgress: setProgress, replacements: replacementImages.current,
      });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      dialogRef.current.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setDownloadName(count === 1 ? file.name : `${file.name}（含 ${count} 个 .merror 文件）`);
    } catch (error) {
      setError(error.message || '导出失败，请重试。');
      if (error.assetKey) setImageIssue(error);
    } finally {
      setProgress(null);
    }
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="mistake-export-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto w-[calc(100%-1.5rem)] max-w-xl overflow-hidden rounded-2xl bg-white p-0 text-slate-800 shadow-xl backdrop:bg-black/45">
      <div className="flex max-h-[min(88dvh,48rem)] flex-col">
        <header className="flex shrink-0 items-start justify-between border-b border-gray-100 px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2 id="mistake-export-title" className="text-lg font-bold">批量导出错题</h2>
            <p className="truncate text-xs text-gray-500">{subjectName || '当前科目'} · 超过单包容量时自动分包为 ZIP</p>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose} disabled={busy}
            className="rounded-lg p-2 hover:bg-gray-100 disabled:opacity-50"><X size={20}/></button>
        </header>

        <div className="shrink-0 space-y-2 px-4 pt-3 sm:px-5">
          <label className="flex items-center gap-2 rounded-lg border border-gray-200 px-3 text-gray-500 focus-within:border-blue-500">
            <Search size={16} aria-hidden="true"/>
            <input aria-label="搜索错题" placeholder="搜索标题、题干或解析" value={keyword} disabled={busy}
              onChange={event => { setKeyword(event.target.value); setVisible(PAGE_SIZE); setRangeStartId(null); setError(''); }}
              className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-slate-800 outline-none"/>
          </label>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="mr-auto text-gray-500">{result && !result.error ? `共 ${matches.length} 题` : ''}</span>
            <button type="button" disabled={busy || !matches.length} aria-pressed={rangeMode}
              onClick={() => { setRangeMode(value => !value); setRangeStartId(null); setError(''); }}
              className="rounded-md px-2 py-1 font-semibold text-blue-700 hover:bg-blue-50 aria-pressed:bg-blue-100 disabled:opacity-40">
              区间选择
            </button>
            <button type="button" disabled={busy || !unselected.length}
              onClick={() => { updateSelection(unselected.map(card => card.id), true); setRangeStartId(null); }}
              className="py-1 font-semibold text-blue-700 disabled:opacity-40">
              全选搜索结果
            </button>
            <button type="button" disabled={busy || !selected.size}
              onClick={() => { setSelected(new Set()); setRangeStartId(null); setError(''); setDownloadName(''); }}
              className="py-1 font-semibold text-gray-600 disabled:opacity-40">清空选择</button>
          </div>
          {rangeMode && (
            <p role="status" className="text-xs text-blue-700">
              {rangeStartIndex === -1 ? '请选择区间起点' : '已标记起点，请选择区间终点'}
            </p>
          )}
        </div>

        <div className="min-h-20 flex-1 overflow-y-auto px-4 pb-2 sm:px-5">
          {!result && <p role="status" className="py-4 text-sm text-gray-500">正在加载错题…</p>}
          {result?.error && <p role="alert" className="py-4 text-sm text-red-700">{result.error}</p>}
          {result && !result.error && !matches.length && (
            <p className="py-4 text-sm text-gray-500">{terms.length ? '没有符合搜索条件的错题。' : '当前科目没有可勾选的错题。'}</p>
          )}
          {matches.slice(0, visible).map((card, index) => (
            <label key={card.id} className={`flex cursor-pointer items-center gap-3 border-b border-gray-100 px-1 py-3 text-sm ${index === rangeStartIndex ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
              <input type="checkbox" checked={selected.has(card.id)} disabled={busy}
                onChange={event => selectCard(card.id, index, event.target.checked)} className="h-4 w-4 shrink-0 accent-blue-600"/>
              <span className="min-w-0 flex-1 break-words">{card.title}</span>
              {index === rangeStartIndex && <span className="shrink-0 text-xs font-semibold text-blue-700">起点</span>}
              <span className="shrink-0 text-xs text-gray-500">{new Date(card.createdAtMs).toLocaleDateString('zh-CN')}</span>
            </label>
          ))}
          {matches.length > visible && (
            <button type="button" disabled={busy} onClick={() => setVisible(value => value + PAGE_SIZE)}
              className="w-full py-3 text-sm font-semibold text-blue-700 disabled:opacity-40">显示更多</button>
          )}
        </div>

        <footer className="shrink-0 space-y-2 border-t border-gray-100 px-4 py-3 sm:px-5">
          {error && (
            <div className="space-y-1">
              <p role="alert" className="text-sm text-red-700">{error}</p>
              {imageIssue && (
                <label className="relative inline-flex cursor-pointer rounded-md bg-blue-50 px-2 py-1.5 text-xs font-semibold text-blue-700 focus-within:ring-2 focus-within:ring-blue-500">
                  上传该图原文件并重试
                  <input type="file" accept="image/*" className="sr-only" onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) void download(file);
                  }}/>
                </label>
              )}
            </div>
          )}
          {downloadName && <p role="status" className="break-all text-xs text-green-700">已发起下载 · {downloadName}</p>}
          <div className="flex items-center gap-2">
            <span className="mr-auto text-sm font-semibold text-slate-700">已选 {selected.size} 题</span>
            <button type="button" disabled={busy || !selected.size || Boolean(result?.error)} onClick={() => download()}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50">
              <Download size={16}/>{busy ? `打包中 ${progress}/${selected.size}` : '导出错题包'}
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  );
}
