import React, { useEffect, useState, useCallback } from 'react';
import {
  ShieldCheck,
  Activity,
  Sliders,
  RefreshCw,
  Check,
  AlertCircle,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { auth } from '../firebase.js';
import { useToast } from '../hooks/use-toast';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '/api';

const STAFF_ROLES = [
  'Super Admin',
  'Director',
  'Admin',
  'Business Head',
  'Snr Manager',
  'Manager',
  'Project Manager',
  'CSM',
  'Snr Executive',
  'Executive',
  'Employee',
  'Intern',
];

const STRICTER_FIELD_OPTIONS = [
  { id: 'dueDate', label: 'Require Due Date' },
  { id: 'estimatedMs', label: 'Require Estimated Time' },
  { id: 'departments', label: 'Require Department' },
];

async function adminFetch(path, options = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Not authenticated');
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
  if (!resp.ok) throw new Error(data.message || data.error || `HTTP ${resp.status}`);
  return data;
}

const AiConnectorAdminPanel = ({ departments = [], clients = [] }) => {
  const { toast } = useToast();
  const [subTab, setSubTab] = useState('config'); // 'config' | 'activity'
  const [config, setConfig] = useState(null);
  const [lockedInvariants, setLockedInvariants] = useState(null);
  const [health, setHealth] = useState(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [newDeptName, setNewDeptName] = useState('');
  const [newClientId, setNewClientId] = useState('');

  const [activity, setActivity] = useState({ summary: null, events: [] });
  const [loadingActivity, setLoadingActivity] = useState(false);
  const [filterEmployee, setFilterEmployee] = useState('');
  const [filterPlatform, setFilterPlatform] = useState('');
  const [filterOutcome, setFilterOutcome] = useState('');

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    setError('');
    try {
      const data = await adminFetch('/ai-connector/config');
      setConfig(data.config);
      setLockedInvariants(data.lockedInvariants);
      setHealth(data.health);
    } catch (e) {
      setError(e.message || 'Could not load AI Connector configuration.');
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  const loadActivity = useCallback(async () => {
    setLoadingActivity(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (filterEmployee.trim()) params.set('employee', filterEmployee.trim());
      if (filterPlatform) params.set('platform', filterPlatform);
      if (filterOutcome) params.set('outcome', filterOutcome);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const data = await adminFetch(`/ai-connector/activity${qs}`);
      setActivity(data);
    } catch (e) {
      setError(e.message || 'Could not load AI Connector activity.');
    } finally {
      setLoadingActivity(false);
    }
  }, [filterEmployee, filterPlatform, filterOutcome]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (subTab === 'activity') loadActivity();
  }, [subTab, loadActivity]);

  const handleSave = async () => {
    if (!config) return;
    setSaving(true);
    setError('');
    try {
      const res = await adminFetch('/ai-connector/config', {
        method: 'PUT',
        body: JSON.stringify(config),
      });
      setConfig(res.config);
      toast({
        title: 'AI Connector settings saved',
        description: 'Changes are reflected immediately by get_task_schema and prompt generation.',
      });
    } catch (e) {
      setError(e.message || 'Failed to save AI Connector configuration.');
    } finally {
      setSaving(false);
    }
  };

  const toggleRole = (role) => {
    if (role === 'Super Admin') return;
    setConfig((prev) => {
      const has = (prev.allowedRoles || []).includes(role);
      const next = has
        ? prev.allowedRoles.filter((r) => r !== role)
        : [...prev.allowedRoles, role];
      return { ...prev, allowedRoles: next };
    });
  };

  const toggleRuleField = (section, key, fieldId) => {
    setConfig((prev) => {
      const map = { ...(prev[section] || {}) };
      const existing = map[key] || { requiredFields: [] };
      const has = (existing.requiredFields || []).includes(fieldId);
      map[key] = {
        ...existing,
        requiredFields: has
          ? existing.requiredFields.filter((f) => f !== fieldId)
          : [...(existing.requiredFields || []), fieldId],
      };
      return { ...prev, [section]: map };
    });
  };

  const addDepartmentRule = () => {
    if (!newDeptName || !config) return;
    if (config.departmentRules?.[newDeptName]) return;
    setConfig((prev) => ({
      ...prev,
      departmentRules: {
        ...(prev.departmentRules || {}),
        [newDeptName]: { requiredFields: ['dueDate'] },
      },
    }));
    setNewDeptName('');
  };

  const removeRule = (section, key) => {
    setConfig((prev) => {
      const next = { ...(prev[section] || {}) };
      delete next[key];
      return { ...prev, [section]: next };
    });
  };

  const addClientRule = () => {
    if (!newClientId || !config) return;
    if (config.clientRules?.[newClientId]) return;
    setConfig((prev) => ({
      ...prev,
      clientRules: {
        ...(prev.clientRules || {}),
        [newClientId]: { requiredFields: ['dueDate'], allowClientVisibility: true },
      },
    }));
    setNewClientId('');
  };

  const activeClients = (clients || []).filter((c) => !c.deleted && !c.archived);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck size={18} className="text-indigo-600" />
            AI Connector Configuration & Audit
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Manage MCP & Free ChatGPT JSON import rules, defaults, limits, and connector activity.
          </p>
        </div>

        <div className="inline-flex bg-slate-100 border border-slate-200 rounded-xl p-1">
          <button
            type="button"
            onClick={() => setSubTab('config')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              subTab === 'config'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sliders size={13} /> Configuration
          </button>
          <button
            type="button"
            onClick={() => setSubTab('activity')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
              subTab === 'activity'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity size={13} /> Activity & Audit
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl bg-red-50 border border-red-200 px-4 py-2.5 text-xs text-red-700">
          <AlertCircle size={15} />
          <span>{error}</span>
        </div>
      )}

      {subTab === 'config' && (
        <>
          {loadingConfig || !config ? (
            <div className="text-xs text-slate-500 py-8 text-center">Loading AI Connector configuration...</div>
          ) : (
            <div className="space-y-5">
              {/* Locked Security Invariants */}
              <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-4 py-3 flex items-start gap-2.5 text-xs text-indigo-900">
                <Lock size={15} className="shrink-0 mt-0.5 text-indigo-600" />
                <div>
                  <strong className="block">Locked PMT Safety Invariants</strong>
                  Mandatory PMT fields ({(lockedInvariants?.mandatoryFields || []).join(', ')}), OAuth 2.1 employee authentication, explicit confirmation, and atomic Firebase persistence can never be weakened or disabled.
                  {health && (
                    <span className="block mt-1 text-[11px] text-indigo-700">
                      MCP Endpoint: <span className="font-mono">{health.mcpEndpoint}</span> · Discovery: <span className="font-mono">{health.oauthDiscovery}</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Status + Global Defaults + Limits */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Access & Global Defaults</h4>
                  <label className="flex items-center justify-between text-xs font-semibold text-slate-800">
                    <span>Enable AI Connector (MCP & JSON Import)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(config.connectorEnabled)}
                      onChange={(e) => setConfig({ ...config, connectorEnabled: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700">
                    <span>Default QC Review Enabled</span>
                    <input
                      type="checkbox"
                      checked={Boolean(config.defaults?.qcEnabled)}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          defaults: { ...config.defaults, qcEnabled: e.target.checked },
                        })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between text-xs text-slate-700">
                    <span>Default Billable (Real Clients)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(config.defaults?.billable)}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          defaults: { ...config.defaults, billable: e.target.checked },
                        })
                      }
                    />
                  </label>
                  <div className="flex items-center justify-between text-xs text-slate-700">
                    <span>Default Reminder Time (24h)</span>
                    <input
                      type="text"
                      value={config.defaults?.reminderTime || '09:00'}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          defaults: { ...config.defaults, reminderTime: e.target.value },
                        })
                      }
                      className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-right"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Operational Limits</h4>
                  <div className="flex items-center justify-between text-xs text-slate-700">
                    <span>Rate Limit (requests / min / employee)</span>
                    <input
                      type="number"
                      min={10}
                      max={240}
                      value={config.limits?.maxRequestsPerMinute ?? 60}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          limits: { ...config.limits, maxRequestsPerMinute: Number(e.target.value) || 60 },
                        })
                      }
                      className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-right"
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-700">
                    <span>Draft Expiry (hours)</span>
                    <input
                      type="number"
                      min={1}
                      max={72}
                      value={config.limits?.draftExpiryHours ?? 24}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          limits: { ...config.limits, draftExpiryHours: Number(e.target.value) || 24 },
                        })
                      }
                      className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-right"
                    />
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-700">
                    <span>Max Tasks per Draft / Import</span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={config.limits?.maxTasksPerDraft ?? 30}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          limits: { ...config.limits, maxTasksPerDraft: Number(e.target.value) || 30 },
                        })
                      }
                      className="w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-right"
                    />
                  </div>
                </div>
              </div>

              {/* Allowed Roles */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Permitted Staff Roles</h4>
                <div className="flex flex-wrap gap-2">
                  {STAFF_ROLES.map((role) => {
                    const active = (config.allowedRoles || []).includes(role);
                    return (
                      <button
                        key={role}
                        type="button"
                        onClick={() => toggleRole(role)}
                        disabled={role === 'Super Admin'}
                        className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                          active
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {role}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Department & Client Stricter Rules */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Department Stricter Rules</h4>
                  <div className="flex gap-2">
                    <select
                      value={newDeptName}
                      onChange={(e) => setNewDeptName(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select department...</option>
                      {departments.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={addDepartmentRule}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-white hover:bg-slate-900"
                    >
                      <Plus size={13} /> Add
                    </button>
                  </div>
                  <div className="space-y-2">
                    {Object.entries(config.departmentRules || {}).map(([dept, rule]) => (
                      <div key={dept} className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                          <span>{dept}</span>
                          <button type="button" onClick={() => removeRule('departmentRules', dept)} className="text-red-600">
                            <Trash2 size={13} />
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {STRICTER_FIELD_OPTIONS.map((f) => (
                            <label key={f.id} className="inline-flex items-center gap-1 text-[11px] text-slate-700">
                              <input
                                type="checkbox"
                                checked={(rule.requiredFields || []).includes(f.id)}
                                onChange={() => toggleRuleField('departmentRules', dept, f.id)}
                              />
                              {f.label}
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Client Stricter Rules</h4>
                  <div className="flex gap-2">
                    <select
                      value={newClientId}
                      onChange={(e) => setNewClientId(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                    >
                      <option value="">Select client...</option>
                      {activeClients.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={addClientRule}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-white hover:bg-slate-900"
                    >
                      <Plus size={13} /> Add
                    </button>
                  </div>
                  <div className="space-y-2">
                    {Object.entries(config.clientRules || {}).map(([cid, rule]) => {
                      const cName = activeClients.find((c) => String(c.id) === String(cid))?.name || cid;
                      return (
                        <div key={cid} className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                            <span>{cName}</span>
                            <button type="button" onClick={() => removeRule('clientRules', cid)} className="text-red-600">
                              <Trash2 size={13} />
                            </button>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {STRICTER_FIELD_OPTIONS.map((f) => (
                              <label key={f.id} className="inline-flex items-center gap-1 text-[11px] text-slate-700">
                                <input
                                  type="checkbox"
                                  checked={(rule.requiredFields || []).includes(f.id)}
                                  onChange={() => toggleRuleField('clientRules', cid, f.id)}
                                />
                                {f.label}
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-xs font-bold bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Check size={14} />
                  {saving ? 'Saving...' : 'Save Configuration'}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {subTab === 'activity' && (
        <div className="space-y-4">
          {activity.summary && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              {[
                { label: 'Total Events', val: activity.summary.totalEvents },
                { label: 'Active Employees', val: activity.summary.activeEmployees },
                { label: 'Tasks Created', val: activity.summary.tasksCreated },
                { label: 'Validation Fails', val: activity.summary.validationFailures },
                { label: 'Duplicates Flagged', val: activity.summary.duplicatesWarned },
                { label: 'Avg Latency', val: `${activity.summary.avgLatencyMs}ms` },
              ].map((kpi) => (
                <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white px-3.5 py-3">
                  <p className="text-[11px] font-semibold text-slate-500">{kpi.label}</p>
                  <p className="text-lg font-extrabold text-slate-900 mt-0.5">{kpi.val}</p>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={filterEmployee}
              onChange={(e) => setFilterEmployee(e.target.value)}
              placeholder="Filter employee..."
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs w-48"
            />
            <select
              value={filterPlatform}
              onChange={(e) => setFilterPlatform(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Platforms</option>
              <option value="mcp">MCP Connector</option>
              <option value="json_import">JSON Import</option>
              <option value="pmt_review">PMT Review</option>
            </select>
            <select
              value={filterOutcome}
              onChange={(e) => setFilterOutcome(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
            >
              <option value="">All Outcomes</option>
              <option value="success">Success</option>
              <option value="validation_failed">Validation Failed</option>
              <option value="persistence_failed">Persistence Failed</option>
              <option value="permission_denied">Permission Denied</option>
            </select>
            <button
              type="button"
              onClick={loadActivity}
              disabled={loadingActivity}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw size={13} className={loadingActivity ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                <tr>
                  <th className="px-3.5 py-2.5">Time</th>
                  <th className="px-3.5 py-2.5">Employee</th>
                  <th className="px-3.5 py-2.5">Platform</th>
                  <th className="px-3.5 py-2.5">Tool</th>
                  <th className="px-3.5 py-2.5">Created</th>
                  <th className="px-3.5 py-2.5">Dupes</th>
                  <th className="px-3.5 py-2.5">Outcome</th>
                  <th className="px-3.5 py-2.5 text-right">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {activity.events.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No AI Connector activity recorded yet.
                    </td>
                  </tr>
                ) : (
                  activity.events.map((ev) => (
                    <tr key={ev.id} className="hover:bg-slate-50">
                      <td className="px-3.5 py-2 text-slate-500 whitespace-nowrap">
                        {new Date(ev.timestamp).toLocaleString()}
                      </td>
                      <td className="px-3.5 py-2 font-semibold text-slate-800">{ev.employeeName}</td>
                      <td className="px-3.5 py-2 text-slate-600">{ev.platform}</td>
                      <td className="px-3.5 py-2 font-mono text-[11px] text-slate-700">{ev.tool}</td>
                      <td className="px-3.5 py-2 text-slate-700">{ev.createdCount || 0}</td>
                      <td className="px-3.5 py-2 text-slate-700">{ev.duplicateWarningsCount || 0}</td>
                      <td className="px-3.5 py-2">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            ev.outcome === 'success'
                              ? 'bg-emerald-50 text-emerald-700'
                              : ev.outcome === 'validation_failed'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-red-50 text-red-700'
                          }`}
                        >
                          {ev.outcome}
                        </span>
                      </td>
                      <td className="px-3.5 py-2 text-right text-slate-500">{ev.latencyMs}ms</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

export default AiConnectorAdminPanel;
