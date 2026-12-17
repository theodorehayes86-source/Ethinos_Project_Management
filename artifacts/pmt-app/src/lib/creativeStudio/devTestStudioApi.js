// DEV-ONLY in-memory Creative Studio API for Test Mode when no Firebase Auth session is active.
// Never used when firebaseUser is present or in production builds (import.meta.env.PROD).
import { BAU_CALENDAR_SCHEMA_GUIDE } from './workflows.js';

function makeCsvTemplate() {
  const headers = BAU_CALENDAR_SCHEMA_GUIDE.map(r => r.col);
  const example = BAU_CALENDAR_SCHEMA_GUIDE.map(r => `"${String(r.example).replace(/"/g, '""')}"`);
  return `${headers.join(',')}\r\n${example.join(',')}\r\n`;
}

function parseSimpleCsv(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { headers: [], rows: [] };
  const splitLine = (line) => {
    const out = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
        else inQ = !inQ;
      } else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const headers = splitLine(lines[0]);
  const rows = lines.slice(1).map(l => {
    const vals = splitLine(l);
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = vals[idx] || ''; });
    return obj;
  });
  return { headers, rows };
}

export function createDevTestStudioApi({ currentUser, clients: appClients = [] } = {}) {
  const now = Date.now();
  const baseClients = appClients.filter(c => c && !c.deleted && !c.archived).slice(0, 6);
  const clients = baseClients.length > 0
    ? baseClients.map(c => ({ id: String(c.id), name: c.name || 'Client' }))
    : [
        { id: 'test-client-1', name: 'Test Client' },
        { id: 'test-client-2', name: 'Ethinos Showcase Brand' },
      ];

  const primaryClient = clients[0];
  const actorName = currentUser?.name || 'Test Super Admin';
  const actorId = String(currentUser?.id || 'test-super-admin');

  const configs = {};
  const workflowsByClient = {};
  const itemsByClient = {};
  const blobsByAssetId = new Map();
  const messagesByItem = new Map();

  const today = new Date();
  const y = today.getUTCFullYear();
  const m = String(today.getUTCMonth() + 1).padStart(2, '0');
  const d1 = `${y}-${m}-18T05:30:00.000Z`;
  const d2 = `${y}-${m}-21T06:30:00.000Z`;
  const d3 = `${y}-${m}-25T08:00:00.000Z`;

  for (const c of clients) {
    configs[c.id] = { enabled: true, timezone: 'Asia/Kolkata', editorIds: [actorId], ownerIds: [actorId] };
    const wfId = `bau-${c.id}`;
    const wfId2 = `bau-flight2-${c.id}`;
    workflowsByClient[c.id] = [
      {
        id: wfId,
        clientId: c.id,
        name: c.id === primaryClient.id ? 'Dec Flight (1–25 Dec)' : `${c.name} BAU Flight 1`,
        workflowType: 'bau',
        color: '#4F46E5',
        startDate: `${y}-${m}-01`,
        endDate: `${y}-${m}-25`,
        revision: 1,
        archived: false,
        calendarShared: c.id === primaryClient.id,
        stage: c.id === primaryClient.id ? 'calendar_shared' : 'calendar_draft',
        decks: c.id === primaryClient.id ? [
          {
            id: 'deck-demo-1',
            title: `${c.name} Dec Flight BAU Deck v1`,
            source: 'link',
            url: 'https://docs.google.com/presentation/d/demo-bau-deck',
            shared: true,
            uploadedAt: now - 3600000,
            uploadedByName: actorName,
          },
        ] : [],
        inputs: c.id === primaryClient.id ? [
          {
            id: 'client-inp-1',
            source: 'link',
            category: 'brief',
            title: `${c.name} Monthly Brand Brief`,
            description: 'Key product focus, festive offers, and brand tone guidelines.',
            url: 'https://docs.google.com/document/d/demo-client-brand-brief',
            uploadedAt: now - 86400000,
            uploadedByName: 'Client Marketing Lead',
            uploadedBySide: 'client',
          },
          {
            id: 'client-inp-2',
            source: 'link',
            category: 'ppt',
            title: 'Q4 Brand Strategy & Product Launch PPT',
            description: 'Reference deck shared from the Client Portal.',
            url: 'https://docs.google.com/presentation/d/demo-client-strategy-ppt',
            uploadedAt: now - 43200000,
            uploadedByName: 'Client Marketing Lead',
            uploadedBySide: 'client',
          },
          {
            id: 'client-inp-3',
            source: 'link',
            category: 'assets',
            title: 'Raw Product Shoot Assets & Brand Kit',
            description: 'High-res product PNGs, logos, and font pack.',
            url: 'https://drive.google.com/drive/folders/demo-client-brand-assets',
            uploadedAt: now - 21600000,
            uploadedByName: 'Client Marketing Lead',
            uploadedBySide: 'client',
          },
        ] : [],
        influencerPlans: [],
        approvals: {},
        tracker: [],
      },
      ...(c.id === primaryClient.id ? [{
        id: wfId2,
        clientId: c.id,
        name: 'Year-End Flight (26–31 Dec)',
        workflowType: 'bau',
        color: '#059669',
        startDate: `${y}-${m}-26`,
        endDate: `${y}-${m}-31`,
        revision: 1,
        archived: false,
        calendarShared: false,
        stage: 'calendar_draft',
        decks: [],
        inputs: [],
        influencerPlans: [],
        approvals: {},
        tracker: [],
      }, {
        id: `camp-festive-${c.id}`,
        clientId: c.id,
        name: 'Festive Launch Campaign',
        workflowType: 'campaign',
        color: '#DB2777',
        startDate: `${y}-${m}-10`,
        endDate: `${y}-${m}-28`,
        revision: 1,
        archived: false,
        calendarShared: false,
        mergedIntoCalendar: null,
        stage: 'deck_draft',
        decks: [
          {
            id: 'camp-deck-1',
            title: 'Festive Launch Campaign Concept Deck v1',
            source: 'link',
            url: 'https://docs.google.com/presentation/d/demo-campaign-deck',
            shared: true,
            uploadedAt: now - 14400000,
            uploadedByName: actorName,
          },
        ],
        inputs: [
          {
            id: 'camp-inp-brief',
            source: 'link',
            category: 'brief',
            title: 'Festive Campaign Brief (Word Doc)',
            description: 'Objectives, hero SKUs, key messaging, and mandatory deliverables.',
            url: 'https://docs.google.com/document/d/demo-campaign-word-brief',
            uploadedAt: now - 172800000,
            uploadedByName: 'Client Marketing Lead',
            uploadedBySide: 'client',
          },
          {
            id: 'camp-inp-range',
            source: 'link',
            category: 'ppt',
            title: 'Timelines & Range Board PPT',
            description: 'SKU range board, launch milestones, and media dates.',
            url: 'https://docs.google.com/presentation/d/demo-range-board-ppt',
            uploadedAt: now - 86400000,
            uploadedByName: 'Client Marketing Lead',
            uploadedBySide: 'client',
          },
        ],
        influencerPlans: [
          {
            id: 'inf-sheet-1',
            source: 'link',
            planKind: 'sheet',
            title: 'Festive Creator Shortlist & Costing Sheet',
            description: '20 macro & micro creators with deliverables and budget.',
            url: 'https://docs.google.com/spreadsheets/d/demo-influencer-sheet',
            shared: true,
            uploadedAt: now - 7200000,
            uploadedByName: actorName,
          },
          {
            id: 'inf-deck-1',
            source: 'link',
            planKind: 'deck',
            title: 'Influencer Strategy & Profiles Deck',
            description: 'Creator profiles, audience fit, and content hooks.',
            url: 'https://docs.google.com/presentation/d/demo-influencer-deck',
            shared: true,
            uploadedAt: now - 3600000,
            uploadedByName: actorName,
          },
        ],
        approvals: {},
        tracker: [],
      }] : []),
    ];
    itemsByClient[c.id] = c.id === primaryClient.id ? [
      {
        id: `demo-post-1-${c.id}`,
        clientId: c.id,
        campaignId: wfId,
        title: 'Festive Product Spotlight Carousel',
        type: 'Carousel',
        ownerId: actorId,
        brief: '3-slide product highlight for monthly BAU cadence.',
        caption: 'Discover our festive edit — crafted for everyday moments.',
        description: 'Warm editorial carousel',
        hashtags: ['#FestiveEdit', '#EthinosBAU'],
        platforms: ['Instagram', 'Facebook'],
        placements: ['meta_ig_feed_square'],
        previewSpecId: 'meta_ig_feed_square',
        profileHandle: '@testclient',
        firstComment: 'Shop the full collection via link in bio!',
        expectedAssetFileNames: ['festive_slide_01.png', 'festive_slide_02.png'],
        assetLink: 'https://drive.google.com/drive/folders/demo-festive-carousel',
        plannedAt: d1,
        timezone: 'Asia/Kolkata',
        revision: 1,
        stage: 'internal_draft',
        shared: true,
        inCalendar: true,
        archived: false,
        scheduled: null,
        assets: [
          {
            id: 'asset-link-1',
            phase: 'reference',
            kind: 'creative',
            source: 'link',
            label: 'Drive creative folder',
            url: 'https://drive.google.com/drive/folders/demo-festive-carousel',
            revision: 1,
            uploadedAt: now - 7200000,
            uploadedByName: actorName,
          },
        ],
        approvals: {},
        feedbackRounds: [],
        publishing: {
          status: 'draft',
          platforms: ['Instagram', 'Facebook'],
          accountHandle: '@testclient',
          scheduledAt: d1,
          timezone: 'Asia/Kolkata',
          firstComment: 'Shop the full collection via link in bio!',
        },
      },
      {
        id: `demo-post-2-${c.id}`,
        clientId: c.id,
        campaignId: wfId,
        title: 'Behind the Scenes Reel',
        type: 'Reel',
        ownerId: actorId,
        brief: '15s studio reel with upbeat audio.',
        caption: 'A quick peek behind the scenes at our studio.',
        description: '9:16 vertical reel',
        hashtags: ['#BehindTheScenes', '#Reels'],
        platforms: ['Instagram', 'YouTube Shorts'],
        placements: ['meta_ig_reel'],
        previewSpecId: 'meta_ig_reel',
        profileHandle: '@testclient',
        expectedAssetFileNames: ['bts_reel_v1.mp4'],
        assetLink: 'https://www.figma.com/file/demo-bts-storyboard',
        plannedAt: d2,
        timezone: 'Asia/Kolkata',
        revision: 1,
        stage: 'internal_draft',
        shared: true,
        inCalendar: true,
        archived: false,
        scheduled: null,
        assets: [
          {
            id: 'asset-link-2',
            phase: 'reference',
            kind: 'creative',
            source: 'link',
            label: 'Figma storyboard',
            url: 'https://www.figma.com/file/demo-bts-storyboard',
            revision: 1,
            uploadedAt: now - 5400000,
            uploadedByName: actorName,
          },
        ],
        approvals: {},
        feedbackRounds: [],
        publishing: {
          status: 'draft',
          platforms: ['Instagram', 'YouTube Shorts'],
          accountHandle: '@testclient',
          scheduledAt: d2,
          timezone: 'Asia/Kolkata',
        },
      },
      {
        id: `demo-post-3-${c.id}`,
        clientId: c.id,
        campaignId: wfId,
        title: 'Customer Testimonial Static',
        type: 'Post',
        ownerId: actorId,
        brief: 'Quote graphic for LinkedIn and X.',
        caption: 'Why teams trust us every month.',
        description: 'Minimal quote card',
        hashtags: ['#CustomerStory'],
        platforms: ['LinkedIn', 'X'],
        placements: ['li_feed_square'],
        previewSpecId: 'li_feed_square',
        profileHandle: '@testclient',
        expectedAssetFileNames: ['testimonial_card.png'],
        assetLink: null,
        plannedAt: d3,
        timezone: 'Asia/Kolkata',
        revision: 1,
        stage: 'final_approved',
        shared: true,
        inCalendar: true,
        archived: false,
        scheduled: null,
        assets: [],
        approvals: { final: { status: 'approved', decidedAt: now - 1800000, decidedByName: 'Demo Client Approver' } },
        feedbackRounds: [],
        publishing: {
          status: 'ready_to_publish',
          platforms: ['LinkedIn', 'X'],
          accountHandle: '@testclient',
          scheduledAt: d3,
          timezone: 'Asia/Kolkata',
        },
      },
    ] : [];
  }

  const approvers = clients.map(c => ({
    uid: `demo-approver-${c.id}`,
    name: `${c.name} Approver`,
    email: `approver@${c.id.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'client'}.test`,
    clientIds: [c.id],
  }));

  const owners = [
    { id: actorId, name: actorName, email: currentUser?.email || 'theo.hayes@ethinos.com', clientIds: clients.map(c => c.id) },
  ];

  const findItem = (clientId, id) => (itemsByClient[clientId] || []).find(i => i.id === id);

  return {
    bootstrap: async () => ({
      clients,
      configs,
      owners,
      approvers,
      campaigns: Object.fromEntries(clients.map(c => [c.id, workflowsByClient[c.id] || []])),
      capabilities: {
        canAccessStudio: true,
        canManageSettings: true,
        canEdit: true,
        editableClientIds: clients.map(c => c.id),
      },
      testMode: true,
    }),
    list: async (clientId) => ({ deliverables: [...(itemsByClient[clientId] || [])] }),
    previewList: async (clientId) => ({ deliverables: (itemsByClient[clientId] || []).filter(i => i.shared && !i.archived) }),
    get: async (clientId, id) => ({ deliverable: findItem(clientId, id) || null }),
    workflows: async (clientId) => ({ workflows: [...(workflowsByClient[clientId] || [])] }),
    workflowTracker: async (clientId, wfId) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      return { tracker: wf?.tracker || [] };
    },
    deliverableTracker: async () => ({ tracker: [] }),
    createCampaign: async (clientId, body) => {
      const wf = {
        id: `wf-${Date.now()}`,
        clientId,
        name: body.name || 'BAU Flight',
        workflowType: body.workflowType || 'bau',
        color: body.color || '#4F46E5',
        startDate: body.startDate || null,
        endDate: body.endDate || null,
        revision: 1,
        archived: false,
        calendarShared: false,
        stage: 'calendar_draft',
        decks: [],
        inputs: [],
        influencerPlans: [],
        approvals: {},
        tracker: [],
      };
      workflowsByClient[clientId] = [...(workflowsByClient[clientId] || []), wf];
      return { campaign: wf, workflow: wf };
    },
    create: async (clientId, body) => {
      const item = {
        ...body,
        id: `demo-item-${Date.now()}`,
        clientId,
        revision: 1,
        stage: 'internal_draft',
        shared: false,
        inCalendar: true,
        archived: false,
        scheduled: null,
        assets: [],
        approvals: {},
        feedbackRounds: [],
        publishing: {
          status: 'draft',
          platforms: body.platforms || [],
          accountHandle: body.profileHandle || null,
          scheduledAt: body.plannedAt || null,
          timezone: body.timezone || 'Asia/Kolkata',
        },
      };
      itemsByClient[clientId] = [item, ...(itemsByClient[clientId] || [])];
      return { deliverable: item };
    },
    update: async (clientId, id, body) => {
      const item = findItem(clientId, id);
      if (!item) throw new Error('Deliverable not found.');
      Object.assign(item, body, { revision: item.revision + 1 });
      return { deliverable: { ...item } };
    },
    asset: async (clientId, id, body) => {
      const item = findItem(clientId, id);
      if (!item) throw new Error('Deliverable not found.');
      const a = {
        id: `asset-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        phase: body.phase || 'reference',
        kind: body.kind || 'creative',
        source: 'link',
        label: body.label || 'External link',
        url: body.url,
        revision: 1,
        uploadedAt: Date.now(),
        uploadedByName: actorName,
      };
      item.assets = [...(item.assets || []), a];
      item.revision += 1;
      return { deliverable: { ...item } };
    },
    uploadDeliverableAsset: async (clientId, id, { file, phase, kind, label, width, height }) => {
      const item = findItem(clientId, id);
      if (!item) throw new Error('Deliverable not found.');
      const aid = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      blobsByAssetId.set(aid, file);
      const mime = file.type || 'application/octet-stream';
      const mediaKind = mime.startsWith('video/') ? 'video' : mime === 'application/pdf' ? 'pdf' : 'image';
      const a = {
        id: aid,
        phase: phase || 'reference',
        kind: kind || 'creative',
        source: 'upload',
        label: label || file.name,
        fileName: file.name,
        mimeType: mime,
        mediaKind,
        sizeBytes: file.size,
        width: width || null,
        height: height || null,
        revision: 1,
        uploadedAt: Date.now(),
        uploadedByName: actorName,
      };
      item.assets = [...(item.assets || []), a];
      item.revision += 1;
      return { deliverable: { ...item }, asset: a };
    },
    fetchDeliverableAssetBlob: async (_clientId, _id, assetId) => {
      const blob = blobsByAssetId.get(assetId);
      if (!blob) throw new Error('Preview asset is stored in this session only.');
      return blob;
    },
    downloadCalendarTemplate: async (_clientId, fmt) => {
      const csv = makeCsvTemplate();
      return {
        blob: new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        fileName: fmt === 'xlsx' ? 'bau-content-calendar-schema.csv' : 'bau-content-calendar-schema.csv',
      };
    },
    previewCalendarImport: async (_clientId, { file }) => {
      const txt = await file.text();
      const { rows } = parseSimpleCsv(txt);
      const validated = rows.map((raw, idx) => {
        const title = raw.Title || raw.title || raw['Post Title'] || '';
        const type = raw['Content Type'] || raw.Type || raw.type || 'Post';
        const date = raw['Planned Date'] || raw.Date || '';
        const time = raw['Planned Time'] || '10:00';
        const plannedAt = /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date}T${time}:00.000Z` : null;
        const assetFiles = String(raw['Asset File Name(s)'] || raw['Asset File Name'] || '').split(/[,;|]+/).map(s => s.trim()).filter(Boolean);
        const assetLink = raw['Asset / Reference Link'] || raw['Asset Link'] || null;
        const errors = [];
        if (!title) errors.push('Title is required.');
        return {
          rowNumber: idx + 2,
          valid: errors.length === 0,
          errors,
          raw,
          parsed: errors.length === 0 ? {
            title,
            type,
            platforms: String(raw.Platforms || raw.Platform || '').split(/[,;|]+/).map(s => s.trim()).filter(Boolean),
            plannedAt,
            timezone: 'Asia/Kolkata',
            expectedAssetFileNames: assetFiles,
            assetLink,
            caption: raw.Caption || '',
            firstComment: raw['First Comment'] || null,
            profileHandle: raw['Account Handle'] || null,
          } : null,
        };
      });
      const validCount = validated.filter(r => r.valid).length;
      return {
        appliedMapping: {},
        totalRows: validated.length,
        validCount,
        invalidCount: validated.length - validCount,
        rows: validated,
      };
    },
    commitCalendarImport: async (clientId, opts) => {
      const preview = await createDevTestStudioApi({ currentUser, clients }).previewCalendarImport(clientId, opts);
      const valid = preview.rows.filter(r => r.valid && r.parsed);
      const created = valid.map((r, idx) => {
        const id = `imp-${Date.now()}-${idx}`;
        const assets = r.parsed.assetLink ? [{
          id: `imp-lk-${id}`,
          phase: 'reference',
          kind: 'creative',
          source: 'link',
          label: 'Calendar asset link',
          url: r.parsed.assetLink,
          revision: 1,
          uploadedAt: Date.now(),
          uploadedByName: actorName,
        }] : [];
        return {
          ...r.parsed,
          id,
          clientId,
          campaignId: opts.workflowId || null,
          ownerId: opts.defaultOwnerId || actorId,
          brief: '',
          description: '',
          hashtags: [],
          placements: [],
          revision: 1,
          stage: 'internal_draft',
          shared: false,
          inCalendar: true,
          archived: false,
          scheduled: null,
          assets,
          approvals: {},
          feedbackRounds: [],
          publishing: {
            status: 'draft',
            platforms: r.parsed.platforms || [],
            accountHandle: r.parsed.profileHandle || null,
            scheduledAt: r.parsed.plannedAt || null,
            timezone: 'Asia/Kolkata',
            firstComment: r.parsed.firstComment || null,
          },
        };
      });
      itemsByClient[clientId] = [...created, ...(itemsByClient[clientId] || [])];
      return { importedCount: created.length, skippedCount: preview.invalidCount, deliverables: created };
    },
    addWorkflowDeckLink: async (clientId, wfId, { title, url }) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Workflow not found.');
      const deck = { id: `deck-${Date.now()}`, title, source: 'link', url, shared: true, uploadedAt: Date.now(), uploadedByName: actorName };
      wf.decks = [...(wf.decks || []), deck];
      wf.revision += 1;
      return { workflow: { ...wf }, deck };
    },
    uploadWorkflowDeck: async (clientId, wfId, { title, file }) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Workflow not found.');
      const deck = { id: `deck-${Date.now()}`, title: title || file.name, source: 'upload', fileName: file.name, shared: true, uploadedAt: Date.now(), uploadedByName: actorName };
      wf.decks = [...(wf.decks || []), deck];
      wf.revision += 1;
      return { workflow: { ...wf }, deck };
    },
    downloadWorkflowFile: async (_clientId, _wfId, _section, fileId, fallbackName) => {
      const blob = blobsByAssetId.get(fileId);
      if (!blob) throw new Error('Sample file download is available for files uploaded in this test session.');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fallbackName || 'download';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    },
    ensureBauWorkflow: async (clientId) => {
      const existing = (workflowsByClient[clientId] || []).find(w => !w.archived && w.workflowType === 'bau');
      if (existing) return { workflow: { ...existing } };
      const c = clients.find(x => x.id === clientId);
      const wf = {
        id: `bau-${clientId}-${Date.now()}`,
        clientId,
        name: `${c?.name || 'Client'} BAU`,
        workflowType: 'bau',
        color: '#4F46E5',
        revision: 1,
        archived: false,
        calendarShared: false,
        stage: 'calendar_draft',
        decks: [],
        inputs: [],
        influencerPlans: [],
        approvals: {},
        tracker: [],
      };
      workflowsByClient[clientId] = [...(workflowsByClient[clientId] || []), wf];
      return { workflow: { ...wf } };
    },
    addWorkflowInputLink: async (clientId, wfId, { title, url, category, description }) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Workflow not found.');
      const inp = {
        id: `inp-${Date.now()}`,
        source: 'link',
        category: category || 'assets',
        title,
        description: description || '',
        url,
        uploadedAt: Date.now(),
        uploadedByName: actorName,
        uploadedBySide: 'agency',
      };
      wf.inputs = [...(wf.inputs || []), inp];
      wf.revision += 1;
      return { workflow: { ...wf }, input: inp };
    },
    uploadWorkflowInput: async (clientId, wfId, { file, title, category, description }, onProgress) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Workflow not found.');
      const id = `inp-${Date.now()}`;
      blobsByAssetId.set(id, file);
      if (onProgress) onProgress(100);
      const inp = {
        id,
        source: 'upload',
        category: category || 'assets',
        title: title || file.name.replace(/\.[^.]+$/i, ''),
        description: description || '',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        uploadedAt: Date.now(),
        uploadedByName: actorName,
        uploadedBySide: 'agency',
      };
      wf.inputs = [...(wf.inputs || []), inp];
      wf.revision += 1;
      return { workflow: { ...wf }, input: inp };
    },
    addInfluencerPlanLink: async (clientId, wfId, { title, url, planKind, description, shared }) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Campaign not found.');
      const plan = {
        id: `inf-${Date.now()}`,
        source: 'link',
        planKind: planKind || 'sheet',
        title,
        description: description || '',
        url,
        shared: shared === true,
        uploadedAt: Date.now(),
        uploadedByName: actorName,
      };
      wf.influencerPlans = [...(wf.influencerPlans || []), plan];
      wf.revision += 1;
      return { workflow: { ...wf }, influencerPlan: plan };
    },
    uploadInfluencerPlan: async (clientId, wfId, { file, title, planKind, description, shared }, onProgress) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Campaign not found.');
      const id = `inf-${Date.now()}`;
      blobsByAssetId.set(id, file);
      if (onProgress) onProgress(100);
      const plan = {
        id,
        source: 'upload',
        planKind: planKind || 'sheet',
        title: title || file.name.replace(/\.[^.]+$/i, ''),
        description: description || '',
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        shared: shared === true,
        uploadedAt: Date.now(),
        uploadedByName: actorName,
      };
      wf.influencerPlans = [...(wf.influencerPlans || []), plan];
      wf.revision += 1;
      return { workflow: { ...wf }, influencerPlan: plan };
    },
    updateInfluencerPlan: async (clientId, wfId, planId, { shared, title, description }) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Campaign not found.');
      wf.influencerPlans = (wf.influencerPlans || []).map(p => (p.id === planId
        ? { ...p, ...(shared !== undefined ? { shared } : {}), ...(title !== undefined ? { title } : {}), ...(description !== undefined ? { description } : {}) }
        : p));
      wf.revision += 1;
      return { workflow: { ...wf } };
    },
    workflowAction: async (clientId, wfId, body) => {
      const wf = (workflowsByClient[clientId] || []).find(w => w.id === wfId);
      if (!wf) throw new Error('Workflow not found.');
      if (body.action === 'share_calendar') {
        wf.calendarShared = true;
        wf.stage = 'calendar_shared';
        (itemsByClient[clientId] || []).filter(i => i.campaignId === wfId).forEach(i => { i.shared = true; i.inCalendar = true; });
      } else if (body.action === 'submit_deck') {
        wf.approvals = { ...(wf.approvals || {}), deck: { status: 'pending', approverUid: body.approverUid, requestedAt: Date.now(), requestedByName: actorName } };
        wf.stage = 'awaiting_deck_approval';
      } else if (body.action === 'merge_to_calendar') {
        if (wf.workflowType === 'campaign' && wf.approvals?.deck?.status !== 'approved') {
          throw new Error('Campaign deck must be approved before merging into the calendar.');
        }
        wf.mergedIntoCalendar = { at: Date.now(), actorName, mergedDeliverableIds: body.deliverableIds || [] };
        wf.calendarShared = true;
        (itemsByClient[clientId] || []).filter(i => i.campaignId === wfId).forEach(i => { i.shared = true; i.inCalendar = true; });
        if (body.submitForApproval) {
          wf.approvals = { ...(wf.approvals || {}), calendar: { status: 'pending', approverUid: body.approverUid, requestedAt: Date.now(), requestedByName: actorName } };
          wf.stage = 'awaiting_calendar_approval';
        }
      } else if (body.action === 'submit_calendar') {
        wf.calendarShared = true;
        wf.approvals = { ...(wf.approvals || {}), calendar: { status: 'pending', approverUid: body.approverUid, requestedAt: Date.now(), requestedByName: actorName } };
        wf.stage = 'awaiting_calendar_approval';
      } else if (body.action === 'decide' && body.target === 'deck') {
        wf.approvals = { ...(wf.approvals || {}), deck: { ...(wf.approvals?.deck || {}), status: body.decision, decidedAt: Date.now(), decidedByName: 'Demo Client', feedback: body.feedback || '' } };
        wf.stage = body.decision === 'approved' ? 'ready_for_final_content' : 'deck_changes';
      } else if (body.action === 'decide' && body.target === 'calendar') {
        wf.approvals = { ...(wf.approvals || {}), calendar: { ...(wf.approvals?.calendar || {}), status: body.decision, decidedAt: Date.now(), decidedByName: 'Demo Client', feedback: body.feedback || '' } };
        wf.stage = body.decision === 'approved' ? 'ready_for_final_content' : 'calendar_changes';
      }
      wf.revision += 1;
      return { workflow: { ...wf } };
    },
    action: async (clientId, id, body) => {
      const item = findItem(clientId, id);
      if (!item) throw new Error('Deliverable not found.');
      if (body.action === 'share') item.shared = true;
      if (body.action === 'unshare') item.shared = false;
      if (body.action === 'archive') item.archived = true;
      if (body.action === 'restore') item.archived = false;
      if (body.action === 'request_approval') {
        item.shared = true;
        item.stage = `awaiting_${body.phase}`;
        item.approvals = { ...(item.approvals || {}), [body.phase]: { status: 'pending', approverUid: body.approverUid, requestedAt: Date.now(), requestedByName: actorName } };
      }
      item.revision += 1;
      return { deliverable: { ...item } };
    },
    messages: async (_clientId, id, thread) => ({ messages: messagesByItem.get(`${id}:${thread}`) || [] }),
    postMessage: async (_clientId, id, { thread, body }) => {
      const key = `${id}:${thread}`;
      const msg = { id: `m-${Date.now()}`, body, authorName: actorName, createdAt: Date.now() };
      messagesByItem.set(key, [...(messagesByItem.get(key) || []), msg]);
      return { message: msg };
    },
    repository: async () => ({ entries: [] }),
    deliveries: async () => ({ deliveries: [] }),
  };
}
