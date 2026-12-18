import React, { useState, useMemo } from 'react';
import {
  X,
  Copy,
  Check,
  Sparkles,
  Upload,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { auth } from '../firebase.js';
import { useToast } from '../hooks/use-toast';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

async function aiAuthFetch(path, options = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in to use AI Task Import.');
  const token = await user.getIdToken();
  const resp = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.message || data.error || `HTTP ${resp.status}`);
  }
  return data;
}

export async function copyDynamicAiPrompt({ clientId, department, toast }) {
  const params = new URLSearchParams();
  if (clientId) params.set('clientId', clientId);
  if (department) params.set('department', department);
  const qs = params.toString() ? `?${params.toString()}` : '';
  const data = await aiAuthFetch(`/ai-connector/prompt${qs}`);
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(data.prompt);
  }
  if (toast) {
    toast({
      title: 'AI Task Prompt copied',
      description: 'Paste it into ChatGPT or Claude along with your email, notes, or brief.',
    });
  }
  return data;
}

const AiTaskImportModal = ({
  open,
  onClose,
  defaultClientId = '',
  currentUser,
  clients = [],
  users = [],
  taskCategories = [],
}) => {
  const { toast } = useToast();
  const [step, setStep] = useState('paste'); // 'paste' | 'preview' | 'done'
  const [rawJson, setRawJson] = useState('');
  const [loading, setLoading] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const [draftId, setDraftId] = useState(null);
  const [revision, setRevision] = useState(1);
  const [confirmationToken, setConfirmationToken] = useState(null);
  const [validation, setValidation] = useState(null);
  const [draftTasks, setDraftTasks] = useState([]);
  const [employeeConfirmed, setEmployeeConfirmed] = useState(false);
  const [createdTasks, setCreatedTasks] = useState([]);

  const clientOptions = useMemo(() => {
    const synthetic = [
      { id: '__personal__', name: 'Personal' },
      { id: '__ethinos__', name: 'Ethinos Internal' },
    ];
    const active = (clients || []).filter((c) => !c.deleted && !c.archived);
    return [...synthetic, ...active];
  }, [clients]);

  const activeUsers = useMemo(
    () => (users || []).filter((u) => u.active !== false && !u.archived && !u.disabled),
    [users],
  );

  const categoryNames = useMemo(
    () =>
      (taskCategories || [])
        .map((c) => (typeof c === 'string' ? c : c?.name))
        .filter(Boolean),
    [taskCategories],
  );

  if (!open) return null;

  const resetAll = () => {
    setStep('paste');
    setRawJson('');
    setError('');
    setDraftId(null);
    setRevision(1);
    setConfirmationToken(null);
    setValidation(null);
    setDraftTasks([]);
    setEmployeeConfirmed(false);
    setCreatedTasks([]);
  };

  const handleClose = () => {
    resetAll();
    onClose();
  };

  const handleCopyPrompt = async () => {
    setCopying(true);
    setError('');
    try {
      await copyDynamicAiPrompt({
        clientId: defaultClientId || undefined,
        department: currentUser?.department || undefined,
        toast,
      });
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (e) {
      setError(e.message || 'Failed to copy AI Task Prompt.');
    } finally {
      setCopying(false);
    }
  };

  const handleValidateJson = async () => {
    if (!rawJson.trim()) {
      setError('Paste the JSON output from ChatGPT or Claude first.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await aiAuthFetch('/ai-connector/import/validate', {
        method: 'POST',
        body: JSON.stringify({
          json: rawJson,
          ...(defaultClientId ? { defaultClientId } : {}),
        }),
      });
      setDraftId(res.draftId);
      setRevision(res.revision);
      setConfirmationToken(res.confirmationToken || null);
      setValidation(res.validation);
      setDraftTasks(res.tasks || []);
      setEmployeeConfirmed(false);
      setStep('preview');
    } catch (e) {
      setError(e.message || 'Could not validate pasted JSON.');
    } finally {
      setLoading(false);
    }
  };

  const updateLocalTask = (tempId, field, value) => {
    setDraftTasks((prev) =>
      prev.map((t) => (t.tempId === tempId ? { ...t, [field]: value } : t)),
    );
    setConfirmationToken(null);
    setEmployeeConfirmed(false);
  };

  const handleRemoveTask = async (tempId) => {
    const remaining = draftTasks.filter((t) => t.tempId !== tempId);
    setDraftTasks(remaining);
    setConfirmationToken(null);
    setEmployeeConfirmed(false);
    if (!draftId) return;
    setLoading(true);
    setError('');
    try {
      const res = await aiAuthFetch('/ai-connector/import/update', {
        method: 'POST',
        body: JSON.stringify({
          draftId,
          removeTempIds: [tempId],
        }),
      });
      setRevision(res.revision);
      setConfirmationToken(res.confirmationToken || null);
      setValidation(res.validation);
      setDraftTasks(res.tasks || []);
    } catch (e) {
      setError(e.message || 'Could not remove task.');
    } finally {
      setLoading(false);
    }
  };

  const handleRevalidate = async () => {
    if (!draftId) return;
    setLoading(true);
    setError('');
    try {
      const res = await aiAuthFetch('/ai-connector/import/update', {
        method: 'POST',
        body: JSON.stringify({
          draftId,
          taskUpdates: draftTasks.map((t) => ({
            tempId: t.tempId,
            clientId: t.clientId || null,
            clientName: t.clientId ? null : (t.clientName || null),
            name: t.name || '',
            comment: t.comment || '',
            category: t.category || null,
            assigneeId: t.assigneeId || null,
            assigneeName: t.assigneeId ? null : (t.assigneeName || null),
            dueDate: t.dueDate || null,
          })),
        }),
      });
      setRevision(res.revision);
      setConfirmationToken(res.confirmationToken || null);
      setValidation(res.validation);
      setDraftTasks(res.tasks || []);
      setEmployeeConfirmed(false);
    } catch (e) {
      setError(e.message || 'Re-validation failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmCreate = async () => {
    if (!draftId || !confirmationToken || !employeeConfirmed) return;
    setLoading(true);
    setError('');
    try {
      const res = await aiAuthFetch('/ai-connector/import/confirm', {
        method: 'POST',
        body: JSON.stringify({
          draftId,
          revision,
          confirmationToken,
          employeeConfirmed: true,
          idempotencyKey: `${draftId}:rev:${revision}`,
        }),
      });
      setCreatedTasks(res.createdTasks || []);
      setStep('done');
      toast({
        title: `Created ${res.createdTasks?.length || 0} task${res.createdTasks?.length === 1 ? '' : 's'}`,
        description: 'Persisted atomically to Ethinos Flow Pro.',
      });
    } catch (e) {
      setError(e.message || 'Task creation failed. No tasks were created.');
    } finally {
      setLoading(false);
    }
  };

  const allIssues = [
    ...(validation?.missingFields || []),
    ...(validation?.invalidFields || []),
    ...(validation?.ambiguousFields || []),
  ];
  const duplicates = validation?.duplicateWarnings || [];
  const isReady = Boolean(validation?.valid && confirmationToken && !loading);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Sparkles size={16} />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Import AI Tasks</h3>
              <p className="text-xs text-slate-500">
                Works with Free or Paid ChatGPT & Claude — validated against live PMT rules.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
            aria-label="Close Import AI Tasks"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === 'paste' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 border border-slate-200 px-4 py-3">
                <div className="text-xs text-slate-600">
                  <strong className="text-slate-800">Step 1:</strong> Copy the live PMT prompt, paste it with your email or meeting notes into ChatGPT/Claude, then paste the JSON output below.
                </div>
                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  disabled={copying}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                >
                  {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                  {copied ? 'Copied Prompt' : 'Copy AI Task Prompt'}
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Paste AI Task JSON
                </label>
                <textarea
                  rows={10}
                  value={rawJson}
                  onChange={(e) => setRawJson(e.target.value)}
                  placeholder='{"tasks": [{"clientName": "Acme", "name": "Publish Q4 SEO Audit", "comment": "...", "category": "SEO Audit", "dueDate": "2026-12-22"}]}'
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-mono text-slate-800 outline-none focus:border-indigo-500"
                />
              </div>
            </>
          )}

          {step === 'preview' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  {validation?.valid ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                      <CheckCircle2 size={13} /> All {draftTasks.length} task{draftTasks.length === 1 ? '' : 's'} valid (rev {revision})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                      <AlertTriangle size={13} /> {allIssues.length} issue{allIssues.length === 1 ? '' : 's'} to resolve before creation
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleRevalidate}
                  disabled={loading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
                  Re-validate
                </button>
              </div>

              {duplicates.length > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1">
                  <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle size={14} /> Potential Duplicate Tasks Detected
                  </p>
                  {duplicates.map((d, idx) => (
                    <p key={idx} className="text-xs text-amber-800">
                      "{d.draftTaskName}" resembles existing task "{d.existingTaskName}" ({d.existingStatus}) — {d.reason}.
                    </p>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                {draftTasks.map((task, idx) => {
                  const taskIssues = allIssues.filter((i) => i.tempId === task.tempId);
                  return (
                    <div
                      key={task.tempId}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-700">
                          Task #{idx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTask(task.tempId)}
                          className="inline-flex items-center gap-1 text-xs text-red-600 hover:text-red-700 font-medium"
                        >
                          <Trash2 size={13} /> Remove
                        </button>
                      </div>

                      {taskIssues.length > 0 && (
                        <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 space-y-0.5">
                          {taskIssues.map((iss, i) => (
                            <p key={i} className="text-xs text-red-700">
                              <strong>{iss.field}:</strong> {iss.message}
                            </p>
                          ))}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Client / Workspace</label>
                          <select
                            value={task.clientId || ''}
                            onChange={(e) => updateLocalTask(task.tempId, 'clientId', e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            <option value="">Select client ({task.clientName || 'unresolved'})</option>
                            {clientOptions.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Category</label>
                          <select
                            value={task.category || ''}
                            onChange={(e) => updateLocalTask(task.tempId, 'category', e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            <option value="">Select category</option>
                            {categoryNames.map((cat) => (
                              <option key={cat} value={cat}>{cat}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Assignee</label>
                          <select
                            value={task.assigneeId ?? ''}
                            onChange={(e) => updateLocalTask(task.tempId, 'assigneeId', e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          >
                            <option value="">Select assignee ({task.assigneeName || 'default'})</option>
                            {activeUsers.map((u) => (
                              <option key={u.id} value={u.id}>{u.name}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">Due Date (YYYY-MM-DD)</label>
                          <input
                            type="text"
                            value={task.dueDate || ''}
                            onChange={(e) => updateLocalTask(task.tempId, 'dueDate', e.target.value)}
                            placeholder="Optional — YYYY-MM-DD"
                            className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Task Name</label>
                        <input
                          type="text"
                          value={task.name || ''}
                          onChange={(e) => updateLocalTask(task.tempId, 'name', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">Description</label>
                        <textarea
                          rows={2}
                          value={task.comment || ''}
                          onChange={(e) => updateLocalTask(task.tempId, 'comment', e.target.value)}
                          className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {validation?.valid && (
                <label className="flex items-start gap-2.5 rounded-xl bg-indigo-50 border border-indigo-200 px-3.5 py-3 text-xs text-indigo-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={employeeConfirmed}
                    onChange={(e) => setEmployeeConfirmed(e.target.checked)}
                    className="mt-0.5 rounded"
                  />
                  <span>
                    I have reviewed all {draftTasks.length} validated task{draftTasks.length === 1 ? '' : 's'}, assignees, dates, and warnings and confirm creating them in Ethinos Flow Pro.
                  </span>
                </label>
              )}
            </>
          )}

          {step === 'done' && (
            <div className="space-y-3 py-4">
              <div className="flex items-center gap-2 text-emerald-700 font-bold text-sm">
                <CheckCircle2 size={18} />
                {createdTasks.length} task{createdTasks.length === 1 ? '' : 's'} created in Ethinos Flow Pro
              </div>
              <div className="rounded-xl border border-slate-200 divide-y divide-slate-200">
                {createdTasks.map((t) => (
                  <div key={t.id} className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <div>
                      <p className="font-semibold text-slate-900">{t.name}</p>
                      <p className="text-slate-500">
                        {t.clientName} · {t.assigneeName}{t.dueDate ? ` · Due ${t.dueDate}` : ''}
                      </p>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500">{t.id}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between px-6 py-3.5 border-t border-slate-200 bg-slate-50">
          {step === 'paste' && (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleValidateJson}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                <Upload size={14} />
                {loading ? 'Validating...' : 'Validate & Preview'}
              </button>
            </>
          )}
          {step === 'preview' && (
            <>
              <button
                type="button"
                onClick={() => setStep('paste')}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200"
              >
                Back to JSON
              </button>
              <div className="flex items-center gap-2">
                {!confirmationToken && (
                  <button
                    type="button"
                    onClick={handleRevalidate}
                    disabled={loading}
                    className="px-4 py-2 rounded-lg text-xs font-bold bg-slate-800 text-white hover:bg-slate-900 disabled:opacity-50"
                  >
                    {loading ? 'Checking...' : 'Apply Edits & Re-validate'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleConfirmCreate}
                  disabled={!isReady || !employeeConfirmed}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 size={14} />
                  {loading ? 'Creating...' : 'Confirm & Create Tasks'}
                </button>
              </div>
            </>
          )}
          {step === 'done' && (
            <>
              <button
                type="button"
                onClick={resetAll}
                className="px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-200"
              >
                Import More
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700"
              >
                Done
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default AiTaskImportModal;
