// Schema-based Excel/CSV Calendar Import modal (staff-only).
import React, { useState } from 'react';
import { Download, Upload, CheckCircle2, AlertTriangle, FileSpreadsheet, RefreshCw } from 'lucide-react';
import { TIMEZONES, formatBytes } from './core.js';
import { CALENDAR_IMPORT_ACCEPT, validateSpreadsheetImportFile } from './workflows.js';
import { inputCls, btnPrimary, btnGhost, Field, Sheet, ErrorBanner } from './StudioUI.jsx';

export default function CalendarImportModal({
  api,
  boot,
  clientId,
  defaultWorkflowId = '',
  workflows = [],
  onClose,
  onImported,
}) {
  const clientOwners = (boot?.owners || []).filter(o => o.clientIds?.includes(clientId));
  const defaultTz = boot?.configs?.[clientId]?.timezone || 'Asia/Kolkata';

  const [file, setFile] = useState(null);
  const [workflowId, setWorkflowId] = useState(defaultWorkflowId || '');
  const [defaultOwnerId, setDefaultOwnerId] = useState(clientOwners[0]?.id || '');
  const [defaultTimezone, setDefaultTimezone] = useState(defaultTz);
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState({});
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const handleDownloadTemplate = async (fmt) => {
    setDownloadingTpl(fmt);
    setError('');
    try {
      const { blob, fileName } = await api.downloadCalendarTemplate(clientId, fmt);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (e) {
      setError(e.message || 'Could not download calendar template.');
    } finally {
      setDownloadingTpl('');
    }
  };

  const runPreview = async (overrideMapping = null) => {
    const check = validateSpreadsheetImportFile(file);
    if (!check.ok) { setError(check.error); return; }
    if (!defaultOwnerId) { setError('Select a default creative owner.'); return; }
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const data = await api.previewCalendarImport(clientId, {
        file,
        workflowId: workflowId || undefined,
        defaultOwnerId,
        defaultTimezone,
        columnMapping: overrideMapping || undefined,
      });
      setPreview(data);
      setMapping(data.appliedMapping || {});
    } catch (e) {
      setError(e.message || 'Could not preview spreadsheet.');
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!file || !preview || preview.validCount === 0) return;
    setBusy(true);
    setError('');
    try {
      const res = await api.commitCalendarImport(clientId, {
        file,
        workflowId: workflowId || undefined,
        defaultOwnerId,
        defaultTimezone,
        columnMapping: mapping,
        skipInvalid,
      });
      setResult(res);
      onImported?.(res);
    } catch (e) {
      setError(e.message || 'Calendar import failed.');
    } finally {
      setBusy(false);
    }
  };

  const activeWorkflows = (workflows || []).filter(w => !w.archived);

  return (
    <Sheet
      wide
      testid="modal-calendar-import"
      title="Import content calendar (Excel / CSV)"
      onClose={busy ? undefined : onClose}
      footer={
        result ? (
          <button type="button" data-testid="button-import-done" onClick={onClose} className={btnPrimary}>
            Done
          </button>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={onClose} className={btnGhost}>Cancel</button>
            {preview ? (
              <>
                <button
                  type="button"
                  data-testid="button-import-revalidate"
                  disabled={busy}
                  onClick={() => runPreview(mapping)}
                  className={btnGhost}
                >
                  <RefreshCw size={12} /> Re-validate mapping
                </button>
                <button
                  type="button"
                  data-testid="button-import-commit"
                  disabled={busy || preview.validCount === 0 || (!skipInvalid && preview.invalidCount > 0)}
                  onClick={handleCommit}
                  className={btnPrimary}
                >
                  <Upload size={12} /> {busy ? 'Importing...' : `Import ${preview.validCount} valid row${preview.validCount === 1 ? '' : 's'}`}
                </button>
              </>
            ) : (
              <button
                type="button"
                data-testid="button-import-preview"
                disabled={busy || !file || !defaultOwnerId}
                onClick={() => runPreview(null)}
                className={btnPrimary}
              >
                <FileSpreadsheet size={12} /> {busy ? 'Validating...' : 'Preview & map columns'}
              </button>
            )}
          </>
        )
      }
    >
      <div className="space-y-4">
        {/* Step 0: Download schema templates */}
        <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-indigo-900">
            <p className="font-bold">Download the schema template first</p>
            <p className="text-[11px] text-indigo-700">Columns are auto-mapped and can be adjusted before importing.</p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="button-download-template-xlsx"
              disabled={!!downloadingTpl}
              onClick={() => handleDownloadTemplate('xlsx')}
              className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
            >
              <Download size={11} /> {downloadingTpl === 'xlsx' ? 'Downloading...' : 'Excel (.xlsx)'}
            </button>
            <button
              type="button"
              data-testid="button-download-template-csv"
              disabled={!!downloadingTpl}
              onClick={() => handleDownloadTemplate('csv')}
              className={`${btnGhost} !py-1.5 !px-2.5 text-[11px]`}
            >
              <Download size={11} /> {downloadingTpl === 'csv' ? 'Downloading...' : 'CSV (.csv)'}
            </button>
          </div>
        </div>

        {error && <ErrorBanner message={error} />}

        {result ? (
          <div data-testid="status-import-complete" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2">
            <p className="text-sm font-bold text-emerald-900 flex items-center gap-2">
              <CheckCircle2 size={16} className="text-emerald-600" />
              Imported {result.importedCount} deliverable{result.importedCount === 1 ? '' : 's'} into the Content Calendar.
            </p>
            {result.skippedCount > 0 && (
              <p className="text-xs text-amber-800">{result.skippedCount} invalid row{result.skippedCount === 1 ? '' : 's'} skipped.</p>
            )}
          </div>
        ) : (
          <>
            <div className="grid @xl:grid-cols-2 gap-3">
              <Field label="Target Campaign / BAU track (optional)">
                <select
                  data-testid="select-import-workflow"
                  disabled={busy}
                  value={workflowId}
                  onChange={e => setWorkflowId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Unassigned (client-wide)</option>
                  {activeWorkflows.map(w => (
                    <option key={w.id} value={w.id}>
                      [{w.workflowType === 'bau' ? 'BAU' : 'Campaign'}] {w.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Default creative owner">
                <select
                  data-testid="select-import-owner"
                  disabled={busy}
                  value={defaultOwnerId}
                  onChange={e => setDefaultOwnerId(e.target.value)}
                  className={inputCls}
                >
                  <option value="">Select owner</option>
                  {clientOwners.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
              </Field>
              <Field label="Default timezone">
                <select
                  data-testid="select-import-timezone"
                  disabled={busy}
                  value={defaultTimezone}
                  onChange={e => setDefaultTimezone(e.target.value)}
                  className={inputCls}
                >
                  {TIMEZONES.map(tz => <option key={tz} value={tz}>{tz}</option>)}
                </select>
              </Field>
              <Field label="Spreadsheet (.xlsx or .csv, max 10 MB)">
                <input
                  data-testid="input-import-file"
                  type="file"
                  accept={CALENDAR_IMPORT_ACCEPT}
                  disabled={busy}
                  onChange={e => {
                    const picked = e.target.files?.[0] || null;
                    setFile(picked);
                    setPreview(null);
                    setMapping({});
                    setError('');
                  }}
                  className={`${inputCls} file:mr-2 file:py-1 file:px-2 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-indigo-50 file:text-indigo-700`}
                />
                {file && (
                  <p className="text-[11px] text-slate-500 mt-1">{file.name} ({formatBytes(file.size)})</p>
                )}
              </Field>
            </div>

            {preview && (
              <div className="space-y-4 pt-2 border-t border-slate-200">
                {/* Summary bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 text-xs">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="font-bold text-slate-800">{preview.totalRows} row{preview.totalRows === 1 ? '' : 's'} detected</span>
                    <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                      <CheckCircle2 size={12} /> {preview.validCount} valid
                    </span>
                    {preview.invalidCount > 0 && (
                      <span className="inline-flex items-center gap-1 font-bold text-red-700">
                        <AlertTriangle size={12} /> {preview.invalidCount} invalid
                      </span>
                    )}
                  </div>
                  {preview.invalidCount > 0 && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={skipInvalid}
                        onChange={e => setSkipInvalid(e.target.checked)}
                      />
                      Skip invalid rows during import
                    </label>
                  )}
                </div>

                {/* Column mapping grid */}
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">
                    Column mapping (schema fields -&gt; spreadsheet columns)
                  </p>
                  <div className="grid @xl:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                    {(preview.schema || []).map(col => (
                      <div key={col.key} className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
                        <span className="font-semibold text-slate-700 w-32 shrink-0 truncate" title={col.label}>
                          {col.label}{col.required ? ' *' : ''}
                        </span>
                        <select
                          data-testid={`select-map-${col.key}`}
                          value={mapping[col.key] || ''}
                          onChange={e => setMapping(prev => ({ ...prev, [col.key]: e.target.value || '' }))}
                          className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-800"
                        >
                          <option value="">-- Unmapped --</option>
                          {(preview.headers || []).map(h => (
                            <option key={h} value={h}>{h}</option>
                          ))}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Validated rows preview */}
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 mb-2">
                    Row validation preview (showing up to 50 rows)
                  </p>
                  <div className="rounded-xl border border-slate-200 overflow-x-auto max-h-56 overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-500">
                          <th className="px-2.5 py-1.5">Row</th>
                          <th className="px-2.5 py-1.5">Status</th>
                          <th className="px-2.5 py-1.5">Title</th>
                          <th className="px-2.5 py-1.5">Type</th>
                          <th className="px-2.5 py-1.5">Platforms</th>
                          <th className="px-2.5 py-1.5">Notes / Errors</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(preview.rows || []).slice(0, 50).map(r => (
                          <tr key={r.rowNumber} className={r.valid ? 'bg-white' : 'bg-red-50'}>
                            <td className="px-2.5 py-1.5 font-semibold text-slate-500">#{r.rowNumber}</td>
                            <td className="px-2.5 py-1.5 whitespace-nowrap">
                              {r.valid ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">Valid</span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-700 border border-red-200 text-[10px] font-bold">Invalid</span>
                              )}
                            </td>
                            <td className="px-2.5 py-1.5 font-semibold text-slate-800 max-w-[180px] truncate">{r.parsed?.title || '—'}</td>
                            <td className="px-2.5 py-1.5 text-slate-600">{r.parsed?.type || '—'}</td>
                            <td className="px-2.5 py-1.5 text-slate-600 max-w-[150px] truncate">{(r.parsed?.platforms || []).join(', ') || '—'}</td>
                            <td className="px-2.5 py-1.5 text-[11px] text-red-700">
                              {r.errors?.length ? r.errors.join('; ') : <span className="text-slate-400">Ready</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
