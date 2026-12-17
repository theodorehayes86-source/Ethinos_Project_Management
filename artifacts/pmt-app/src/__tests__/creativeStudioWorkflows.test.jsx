import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  TYPES,
  ASSET_KINDS,
} from '../lib/creativeStudio/core.js';
import {
  PLACEMENT_BY_ID,
  SAFE_ZONES,
  resolveDeliverablePlacements,
} from '../lib/creativeStudio/previewSpecs.js';
import {
  WORKFLOW_COLOR_PALETTE,
  resolveWorkflowColor,
  computeWorkflowSteps,
  countWorkflowPendingApprovals,
  fmtDateTime,
  validateWorkflowFile,
  validateSpreadsheetImportFile,
} from '../lib/creativeStudio/workflows.js';
import { ActorSideBadge, StampMeta, TrackerTable } from '../lib/creativeStudio/StudioTracker.jsx';
import { WorkflowDetailPanel } from '../lib/creativeStudio/WorkflowComponents.jsx';
import CalendarImportModal from '../lib/creativeStudio/CalendarImportModal.jsx';
import StudioCreativePreview from '../lib/creativeStudio/StudioCreativePreview.jsx';
import StudioAssetViewer from '../lib/creativeStudio/StudioAssetViewer.jsx';

describe('Desktop Creative Studio BAU & Campaign Workflows, Trackers, Banners, and Full-screen', () => {
  it('registers Banner deliverable type, banner asset kind, and official YouTube/Meta/X banner specs', () => {
    expect(TYPES).toContain('Banner');
    expect(ASSET_KINDS.some(k => k.id === 'banner')).toBe(true);

    expect(PLACEMENT_BY_ID.yt_channel_banner).toMatchObject({ w: 2560, h: 1440, safeZone: 'yt_channel_banner' });
    expect(PLACEMENT_BY_ID.meta_fb_page_cover).toMatchObject({ w: 851, h: 315, safeZone: 'meta_fb_page_cover' });
    expect(PLACEMENT_BY_ID.meta_fb_event_cover).toMatchObject({ w: 1920, h: 1005 });
    expect(PLACEMENT_BY_ID.meta_fb_group_cover).toMatchObject({ w: 1640, h: 856, safeZone: 'meta_fb_group_cover' });
    expect(PLACEMENT_BY_ID.x_header_banner).toMatchObject({ w: 1500, h: 500, safeZone: 'x_header_banner' });

    expect(SAFE_ZONES.yt_channel_banner.label).toContain('1546×423');
    expect(SAFE_ZONES.yt_channel_banner.label).toContain('2560×423');
    expect(SAFE_ZONES.x_header_banner.avatarZone).toBe(true);

    const resolved = resolveDeliverablePlacements({ type: 'Banner', platforms: ['YouTube', 'Facebook', 'X'], assets: [] });
    const ids = resolved.map(p => p.id);
    expect(ids).toEqual(expect.arrayContaining([
      'yt_channel_banner',
      'meta_fb_page_cover',
      'meta_fb_event_cover',
      'meta_fb_group_cover',
      'x_header_banner',
    ]));
  });

  it('computes distinct pipeline steps for BAU vs Campaign tracks', () => {
    const bauSteps = computeWorkflowSteps({
      workflowType: 'bau',
      inputs: [{ id: 'i1' }],
      approvals: { calendar: { status: 'approved' }, deck: { status: 'pending' } },
    }, []);
    expect(bauSteps.map(s => s.id)).toEqual(['inputs', 'calendar', 'deck', 'final']);
    expect(bauSteps.find(s => s.id === 'calendar').status).toBe('done');
    expect(bauSteps.find(s => s.id === 'deck').status).toBe('waiting');

    const campSteps = computeWorkflowSteps({
      workflowType: 'campaign',
      inputs: [{ id: 'i1' }],
      approvals: { deck: { status: 'approved' }, calendar: { status: 'pending' } },
      mergedIntoCalendar: { at: Date.now(), mergedCount: 3 },
    }, []);
    expect(campSteps.map(s => s.id)).toEqual(['inputs', 'deck', 'merge', 'calendar', 'final']);
    expect(campSteps.find(s => s.id === 'deck').status).toBe('done');
    expect(campSteps.find(s => s.id === 'merge').status).toBe('done');
    expect(campSteps.find(s => s.id === 'calendar').status).toBe('waiting');
  });

  it('counts pending approvals accurately for staff vs external client approvers', () => {
    const wf = {
      id: 'w1',
      workflowType: 'bau',
      approvals: {
        calendar: { status: 'pending', approverUid: 'client-1' },
        deck: { status: 'pending', approverUid: 'client-2' },
      },
    };
    const delivs = [
      { id: 'd1', stage: 'awaiting_final', archived: false, approvals: { final: { status: 'pending', approverUid: 'client-1' } } },
    ];

    const staffCount = countWorkflowPendingApprovals(wf, delivs);
    expect(staffCount.total).toBe(3);

    const client1Count = countWorkflowPendingApprovals(wf, delivs, { uid: 'client-1', external: true, readOnly: false });
    expect(client1Count.total).toBe(2);
    expect(client1Count.calendarPending).toBe(true);
    expect(client1Count.deckPending).toBe(false);
    expect(client1Count.deliverablePending).toBe(1);
  });

  it('resolves curated workflow colour palette and validates Office/media/spreadsheet uploads', () => {
    expect(WORKFLOW_COLOR_PALETTE).toHaveLength(10);
    expect(resolveWorkflowColor('#7c3aed')).toBe('#7C3AED');
    expect(resolveWorkflowColor('#000000')).toBe(WORKFLOW_COLOR_PALETTE[0].hex);

    expect(validateWorkflowFile({ name: 'plan.xlsx', type: '', size: 1024 }).ok).toBe(true);
    expect(validateWorkflowFile({ name: 'brief.docx', type: '', size: 1024 }).ok).toBe(true);
    expect(validateWorkflowFile({ name: 'deck.pptx', type: '', size: 1024 }).ok).toBe(true);
    expect(validateWorkflowFile({ name: 'script.exe', type: '', size: 1024 }).ok).toBe(false);

    expect(validateSpreadsheetImportFile({ name: 'calendar.xlsx', size: 2048 }).ok).toBe(true);
    expect(validateSpreadsheetImportFile({ name: 'calendar.csv', size: 2048 }).ok).toBe(true);
    expect(validateSpreadsheetImportFile({ name: 'calendar.pdf', size: 2048 }).ok).toBe(false);
  });

  it('formats explicit date and time and renders Client/Agency attribution badges and TrackerTable', () => {
    const ts = Date.UTC(2026, 11, 17, 9, 5, 0);
    const formatted = fmtDateTime(ts, 'Asia/Kolkata');
    expect(formatted).toMatch(/17/);
    expect(formatted).toMatch(/Dec/);
    expect(formatted).toMatch(/2026/);
    expect(formatted).toMatch(/\d{1,2}:\d{2}/);

    const stampHtml = renderToStaticMarkup(
      <StampMeta prefix="Uploaded" at={ts} actorName="Asha Client" actorSide="client" tz="Asia/Kolkata" />
    );
    expect(stampHtml).toContain('Uploaded');
    expect(stampHtml).toContain('Asha Client');
    expect(stampHtml).toContain('Client');
    expect(stampHtml).toContain('2026');

    const badgeHtml = renderToStaticMarkup(<ActorSideBadge side="agency" />);
    expect(badgeHtml).toContain('Agency');

    const tableHtml = renderToStaticMarkup(
      <TrackerTable
        tz="Asia/Kolkata"
        events={[
          { id: 'e1', at: ts, category: 'upload', action: 'input_uploaded', targetLabel: 'Q4 Content Sheet.xlsx', actorName: 'Asha Client', actorSide: 'client' },
          { id: 'e2', at: ts + 60000, category: 'approval', action: 'calendar_approved', targetLabel: 'January BAU', actorName: 'Asha Client', actorSide: 'client' },
        ]}
      />
    );
    expect(tableHtml).toContain('Q4 Content Sheet.xlsx');
    expect(tableHtml).toContain('Uploaded input file');
    expect(tableHtml).toContain('Approved content calendar');
    expect(tableHtml).toContain('Client');
  });

  it('renders Banner mockups with safe-zone overlays and Full-screen controls in StudioCreativePreview and StudioAssetViewer', () => {
    const bannerItem = {
      id: 'b1',
      clientId: 'c1',
      title: 'Channel Refresh Banner',
      type: 'Banner',
      revision: 1,
      platforms: ['YouTube', 'Facebook', 'X'],
      placements: ['yt_channel_banner', 'meta_fb_page_cover', 'x_header_banner'],
      assets: [
        {
          id: 'a1',
          phase: 'final',
          kind: 'banner',
          source: 'link',
          url: 'https://cdn.example.test/yt-banner.png',
          label: 'YouTube Banner 2560x1440',
          uploadedAt: Date.UTC(2026, 11, 17, 10, 0, 0),
          uploadedByName: 'Ravi Designer',
          uploadedBySide: 'agency',
        },
      ],
    };

    const previewHtml = renderToStaticMarkup(
      <StudioCreativePreview item={bannerItem} api={{}} clientName="Ethinos" isClientView={false} />
    );
    expect(previewHtml).toContain('button-preview-fullscreen');
    expect(previewHtml).toContain('mockup-yt_channel_banner');
    expect(previewHtml).toContain('2560×1440');
    expect(previewHtml).toContain('1546×423');

    const viewerHtml = renderToStaticMarkup(
      <StudioAssetViewer item={bannerItem} api={{}} isClientView={false} />
    );
    expect(viewerHtml).toContain('button-open-lightbox');
    expect(viewerHtml).toContain('Full-screen');
    expect(viewerHtml).toContain('Ravi Designer');
    expect(viewerHtml).toContain('Agency');
  });

  it('renders WorkflowDetailPanel for Campaign and BAU tracks and CalendarImportModal', () => {
    const campaignWf = {
      id: 'wf-camp',
      clientId: 'c1',
      name: 'Diwali Launch',
      workflowType: 'campaign',
      color: '#7C3AED',
      stage: 'awaiting_deck_approval',
      revision: 2,
      inputs: [],
      decks: [{ id: 'dk1', title: 'Launch Deck v1', source: 'link', url: 'https://example.test/deck', shared: true, uploadedAt: Date.UTC(2026, 11, 17, 8, 0, 0), uploadedByName: 'Priya', uploadedBySide: 'agency' }],
      influencerPlans: [],
      approvals: { deck: { status: 'pending', approverUid: 'u-client', requestedAt: Date.UTC(2026, 11, 17, 8, 30, 0), requestedByName: 'Priya', requestedBySide: 'agency' } },
    };

    const campHtml = renderToStaticMarkup(
      <WorkflowDetailPanel
        api={{}}
        boot={{ approvers: [{ uid: 'u-client', name: 'Asha', clientIds: ['c1'] }], configs: { c1: { timezone: 'Asia/Kolkata' } } }}
        workflow={campaignWf}
        deliverables={[]}
        allWorkflows={[campaignWf]}
        editable={true}
        clientName="Harbour"
        isClientView={false}
      />
    );
    expect(campHtml).toContain('Diwali Launch');
    expect(campHtml).toContain('Campaign');
    expect(campHtml).toContain('Influencer plans');
    expect(campHtml).toContain('Merge campaign into Content Calendar');
    expect(campHtml).toContain('banner-workflow-pending-approvals');

    const importHtml = renderToStaticMarkup(
      <CalendarImportModal
        api={{}}
        boot={{ owners: [{ id: 'o1', name: 'Priya', clientIds: ['c1'] }], configs: { c1: { timezone: 'Asia/Kolkata' } } }}
        clientId="c1"
        workflows={[campaignWf]}
        onClose={() => {}}
      />
    );
    expect(importHtml).toContain('Import content calendar');
    expect(importHtml).toContain('Excel (.xlsx)');
    expect(importHtml).toContain('CSV (.csv)');
  });
});
