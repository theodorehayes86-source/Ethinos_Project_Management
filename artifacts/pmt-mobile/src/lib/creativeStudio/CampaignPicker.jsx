// Client-scoped campaign selector with optional inline creation for authorized Studio editors.
// Duplicated in pmt-mobile; keep in sync.
import React, { useState } from 'react';
import { Plus, Check, X } from 'lucide-react';
import { inputCls, btnPrimary, btnGhost } from './StudioUI.jsx';
import { ALWAYS_ON_CAMPAIGN_ID, ALWAYS_ON_CAMPAIGN_LABEL } from './core.js';
import { WORKFLOW_COLOR_PALETTE, WORKFLOW_TYPES } from './workflows.js';

export default function CampaignPicker({
  api,
  clientId,
  campaigns = [],
  value = '',
  onChange,
  onCreated,
  allowCreate = true,
  disabled = false,
  required = false,
  includeAlwaysOn = true,
  unassignedLabel = 'Unassigned (client-wide)',
  testid = 'select-campaign',
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [workflowType, setWorkflowType] = useState('campaign');
  const [color, setColor] = useState(WORKFLOW_COLOR_PALETTE[0].hex);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const active = campaigns.filter(c => !c.archived);
  const currentArchived = value ? campaigns.find(c => c.id === value && c.archived) : null;

  const create = async () => {
    const trimmed = name.trim();
    if (!trimmed) { setError('Enter a campaign or BAU track name.'); return; }
    if (!clientId) { setError('Choose a client first.'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await api.createCampaign(clientId, { name: trimmed, workflowType, color });
      if (res?.campaign) {
        onCreated?.(clientId, res.campaign);
        onChange?.(res.campaign.id);
        setName('');
        setAdding(false);
      }
    } catch (e) {
      setError(e.message || 'Could not create campaign.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-1.5">
        <select
          data-testid={testid}
          disabled={disabled || !clientId}
          required={required}
          value={value || ''}
          onChange={e => onChange?.(e.target.value || '')}
          className={`${inputCls} flex-1 min-w-0`}
        >
          <option value="">{required ? 'Choose a campaign / BAU track' : unassignedLabel}</option>
          {includeAlwaysOn && (
            <option value={ALWAYS_ON_CAMPAIGN_ID}>{ALWAYS_ON_CAMPAIGN_LABEL}</option>
          )}
          {currentArchived && (
            <option value={currentArchived.id}>[{currentArchived.workflowType === 'bau' ? 'BAU' : 'Campaign'}] {currentArchived.name} (Archived)</option>
          )}
          {active.map(c => (
            <option key={c.id} value={c.id}>[{c.workflowType === 'bau' ? 'BAU' : 'Campaign'}] {c.name}</option>
          ))}
        </select>
        {allowCreate && !disabled && clientId && !adding && (
          <button
            type="button"
            data-testid={`${testid}-new`}
            onClick={() => { setAdding(true); setError(''); }}
            className={`${btnGhost} shrink-0 !py-2`}
            title="Create a new BAU or Campaign track for this client"
          >
            <Plus size={12} /> New
          </button>
        )}
      </div>
      {adding && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-2.5 space-y-2" data-testid={`${testid}-inline-create`}>
          <div className="flex items-center gap-1.5">
            <input
              data-testid={`${testid}-new-name`}
              type="text"
              maxLength={120}
              value={name}
              onChange={e => { setName(e.target.value); setError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); create(); } }}
              placeholder="New BAU or Campaign name"
              className={`${inputCls} flex-1 min-w-0 !py-1.5`}
              autoFocus
            />
            <button type="button" data-testid={`${testid}-new-submit`} disabled={busy} onClick={create} className={`${btnPrimary} !py-1.5 !px-2.5 shrink-0`}>
              <Check size={12} /> {busy ? 'Adding' : 'Add'}
            </button>
            <button type="button" onClick={() => { setAdding(false); setName(''); setError(''); }} className={`${btnGhost} !py-1.5 !px-2 shrink-0`} aria-label="Cancel">
              <X size={12} />
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              {WORKFLOW_TYPES.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setWorkflowType(t.id)}
                  className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border ${workflowType === t.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'}`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              {WORKFLOW_COLOR_PALETTE.slice(0, 8).map(c => (
                <button
                  key={c.hex}
                  type="button"
                  title={c.name}
                  aria-label={`Colour ${c.name}`}
                  onClick={() => setColor(c.hex)}
                  className={`w-4 h-4 rounded-full ${color === c.hex ? 'ring-2 ring-offset-1 ring-indigo-600' : ''}`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
          </div>
          {error && <p data-testid={`${testid}-new-error`} className="text-[11px] font-semibold text-red-600">{error}</p>}
        </div>
      )}
    </div>
  );
}
