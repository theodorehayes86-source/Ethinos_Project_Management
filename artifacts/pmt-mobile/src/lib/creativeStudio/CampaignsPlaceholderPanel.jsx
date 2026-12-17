// Clean placeholder for the Campaigns workstream on the Client Page.
// Kept intentionally separate while the BAU workstream is active; ready for the Campaigns rebuild.
import React from 'react';
import { Megaphone, ArrowLeft, Layers, Sparkles, CalendarDays, FileSpreadsheet } from 'lucide-react';
import { btnPrimary } from './StudioUI.jsx';

export default function CampaignsPlaceholderPanel({ clientName, onSwitchToBau }) {
  return (
    <section
      data-testid="panel-campaigns-placeholder"
      className="rounded-2xl border border-slate-200 bg-white p-6 md:p-8 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="h-11 w-11 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center shrink-0">
            <Megaphone size={20} className="text-indigo-600" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-extrabold text-slate-900">Campaigns Workstream</h2>
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide bg-slate-100 text-slate-700 border border-slate-200">
                Coming Next
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl">
              Campaigns for <span className="font-semibold text-slate-700">{clientName || 'this client'}</span> are separated from BAU and will be rebuilt here as a dedicated workstream.
            </p>
          </div>
        </div>
        {onSwitchToBau && (
          <button
            type="button"
            data-testid="button-switch-to-bau-from-campaigns"
            onClick={onSwitchToBau}
            className={btnPrimary}
          >
            <ArrowLeft size={14} /> Open BAU Workstream
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Sparkles size={13} className="text-indigo-600" /> Campaign Concepts & Decks
          </div>
          <p className="text-[11px] text-slate-500">
            Dedicated campaign briefs, key visual concept decks, and client sign-off separate from monthly BAU.
          </p>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <Layers size={13} className="text-indigo-600" /> Multi-Size Banners & Media
          </div>
          <p className="text-[11px] text-slate-500">
            Platform banner matrices, paid ad sets, and influencer plans aligned to each campaign flight.
          </p>
        </div>
        <div className="rounded-xl border border-slate-100 bg-slate-50/80 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
            <CalendarDays size={13} className="text-indigo-600" /> Launch Flight & Publishing
          </div>
          <p className="text-[11px] text-slate-500">
            Campaign launch schedules sharing the same social auto-publishing contract built into BAU.
          </p>
        </div>
      </div>

      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-4 py-3 flex items-center gap-2 text-xs text-slate-500">
        <FileSpreadsheet size={14} className="text-slate-400 shrink-0" />
        <span>Use the <strong className="text-slate-700">BAU</strong> workstream today for Excel calendar uploads, filename-mapped assets, shareable calendars, deck approvals, and final content sign-offs.</span>
      </div>
    </section>
  );
}
