// Dedicated Client Uploads tab in the Client Portal (separate from Tasks & Creative approvals).
// Lets external clients upload Assets, Briefs (Word/PDF), PPTs (Timelines / Range Boards),
// and external links (Drive, Figma, Dropbox, Slides) straight to their BAU Flight or Campaign.
// Duplicated in pmt-mobile; keep in sync.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, FolderUp, Building2 } from 'lucide-react';
import { createStudioApi } from './core.js';
import { resolveWorkflowColor, formatFlightRange } from './workflows.js';
import ClientSharedInputsSection from './ClientSharedInputsSection.jsx';
import { btnGhost, ErrorBanner, SkeletonList, EmptyState } from './StudioUI.jsx';

export default function PortalUploads({ auth, apiBase, onRevoked, api: injectedApi, scopedClientId = null }) {
  const realApi = useMemo(
    () => (injectedApi ? null : createStudioApi({ base: apiBase, getToken: async () => (auth.currentUser ? auth.currentUser.getIdToken() : null) })),
    [auth, apiBase, injectedApi]
  );
  const api = injectedApi || realApi;

  const [clients, setClients] = useState(null);
  const [workflowsByClient, setWorkflowsByClient] = useState({});
  const [selectedClientId, setSelectedClientId] = useState(null);
  const [selectedTargetWfId, setSelectedTargetWfId] = useState('auto');
  const [error, setError] = useState('');
  const seq = useRef(0);

  const load = useCallback(async () => {
    const s = ++seq.current;
    try {
      const b = await api.bootstrap();
      const rawCl = b.clients || [];
      const cl = scopedClientId ? rawCl.filter(c => String(c.id) === String(scopedClientId)) : rawCl;
      const wfResults = await Promise.allSettled(
        cl.map(c => (api.workflows ? api.workflows(c.id).then(d => ({ clientId: c.id, list: (d.workflows || []).filter(w => !w.archived) })) : Promise.resolve({ clientId: c.id, list: [] })))
      );
      if (s !== seq.current) return;
      const byClient = {};
      for (const r of wfResults) {
        if (r.status === 'fulfilled') byClient[r.value.clientId] = r.value.list;
      }
      setClients(cl);
      setWorkflowsByClient(byClient);
      setSelectedClientId(prev => (prev && cl.some(c => c.id === prev) ? prev : (cl[0]?.id || null)));
      setError('');
    } catch (e) {
      if (s !== seq.current) return;
      setClients(null);
      setError(e?.message || 'Could not load upload workspace.');
      if (e?.status === 401 || e?.status === 403) onRevoked?.();
    }
  }, [api, onRevoked, scopedClientId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => { seq.current += 1; clearInterval(t); };
  }, [load]);

  const upsertWorkflow = useCallback((wf) => {
    if (!wf?.clientId || !wf?.id) return;
    setWorkflowsByClient(prev => {
      const list = prev[wf.clientId] || [];
      const exists = list.some(w => w.id === wf.id);
      return { ...prev, [wf.clientId]: exists ? list.map(w => (w.id === wf.id ? wf : w)) : [...list, wf] };
    });
  }, []);

  if (error) return <ErrorBanner message={error} onRetry={load} />;
  if (clients === null) return <SkeletonList rows={3} />;
  if (clients.length === 0) {
    return (
      <EmptyState
        icon={<FolderUp size={22} />}
        title="No upload workspaces enabled"
        body="Ask your Ethinos team to enable Creative Studio for your workspace so you can upload briefs, PPTs, and brand assets here."
      />
    );
  }

  const activeClient = clients.find(c => c.id === selectedClientId) || clients[0];
  const clientWorkflows = workflowsByClient[activeClient.id] || [];
  const defaultWf = clientWorkflows.find(w => w.workflowType === 'bau') || clientWorkflows[0] || null;
  const targetWorkflow = selectedTargetWfId !== 'auto'
    ? (clientWorkflows.find(w => w.id === selectedTargetWfId) || defaultWf)
    : defaultWf;

  return (
    <div data-testid="panel-portal-client-uploads" className="space-y-4">
      {/* Header & Workspace / Track Selector */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <FolderUp size={16} className="text-indigo-600" />
              Upload / Repository
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Share brand assets, Word briefing documents, PowerPoint timelines &amp; range boards, or external links directly with your Ethinos team.
            </p>
          </div>
          <button type="button" onClick={load} className={`${btnGhost} !py-1.5 !px-2.5 text-xs`} aria-label="Refresh uploads">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {/* Multi-client switcher if the client account spans >1 brand */}
        {clients.length > 1 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {clients.map(c => {
              const active = c.id === activeClient.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => { setSelectedClientId(c.id); setSelectedTargetWfId('auto'); }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                    active ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Building2 size={12} /> {c.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Optional BAU Flight / Campaign target selector when multiple tracks exist */}
        {clientWorkflows.length > 1 && (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
            <span className="text-[11px] font-bold text-slate-500">Upload to:</span>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedTargetWfId('auto')}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                  selectedTargetWfId === 'auto' ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                All Uploads ({clientWorkflows.reduce((sum, w) => sum + (w.inputs || []).length, 0)})
              </button>
              {clientWorkflows.map(wf => {
                const color = resolveWorkflowColor(wf.color);
                const range = formatFlightRange(wf.startDate, wf.endDate);
                const active = selectedTargetWfId === wf.id;
                return (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => setSelectedTargetWfId(wf.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                      active ? 'border-slate-900 bg-slate-50 text-slate-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                    style={{ borderLeftWidth: '3px', borderLeftColor: color }}
                  >
                    <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                    <span>{wf.workflowType === 'bau' ? 'BAU' : 'Campaign'}: {wf.name}</span>
                    {range && <span className="text-[10px] font-semibold text-slate-400">({range})</span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Shared Assets / Brief / PPT Upload & List Section */}
      <ClientSharedInputsSection
        api={api}
        clientId={activeClient.id}
        clientName={activeClient.name}
        workflow={targetWorkflow}
        workflows={selectedTargetWfId === 'auto' ? clientWorkflows : (targetWorkflow ? [targetWorkflow] : [])}
        canUpload={true}
        isClientPortal={true}
        readOnly={false}
        onWorkflowUpdated={upsertWorkflow}
      />
    </div>
  );
}
