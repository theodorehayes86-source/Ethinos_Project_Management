import { describe, it, expect, vi, afterEach } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createStudioApi, localToUtc, utcToLocal, dayKey, monthKey, urgency, summarize, clientVisible,
  parseStudioLink, isHttps, relativeDay, formatBytes, campaignFor,
} from '../lib/creativeStudio/core.js';
import { staffCandidatesFor, peopleIndex } from '../lib/creativeStudio/StudioControlPanel.jsx';

const H = 3600000;

describe('timezone conversion', () => {
  it('converts IST local time to UTC and back', () => {
    expect(localToUtc('2026-10-15', '09:00', 'Asia/Kolkata')).toBe('2026-10-15T03:30:00.000Z');
    expect(utcToLocal('2026-10-15T03:30:00.000Z', 'Asia/Kolkata')).toEqual({ date: '2026-10-15', time: '09:00' });
  });
  it('crosses midnight correctly', () => {
    expect(localToUtc('2026-10-16', '02:00', 'Asia/Kolkata')).toBe('2026-10-15T20:30:00.000Z');
    expect(dayKey('2026-10-15T20:30:00.000Z', 'Asia/Kolkata')).toBe('2026-10-16');
    expect(dayKey('2026-10-15T20:30:00.000Z', 'UTC')).toBe('2026-10-15');
    expect(monthKey('2026-10-31T19:00:00.000Z', 'Asia/Kolkata')).toBe('2026-11');
  });
  it('is daylight-saving safe', () => {
    expect(localToUtc('2026-03-07', '09:00', 'America/New_York')).toBe('2026-03-07T14:00:00.000Z');
    expect(localToUtc('2026-03-09', '09:00', 'America/New_York')).toBe('2026-03-09T13:00:00.000Z');
    expect(localToUtc('2026-10-26', '09:00', 'Europe/London')).toBe('2026-10-26T09:00:00.000Z');
    expect(utcToLocal(localToUtc('2026-11-01', '01:30', 'America/New_York'), 'America/New_York').time).toBe('01:30');
  });
  it('returns null without a date', () => { expect(localToUtc('', '09:00', 'UTC')).toBeNull(); });
});

describe('urgency and counts', () => {
  const now = Date.parse('2026-10-10T06:30:00.000Z'); // 12:00 IST
  const base = { timezone: 'Asia/Kolkata', archived: false, scheduled: null, stage: 'in_production' };
  it('classifies overdue, soon, unplanned and far', () => {
    expect(urgency({ ...base, plannedAt: new Date(now - H).toISOString() }, now)).toBe('overdue');
    expect(urgency({ ...base, plannedAt: '2026-10-13T12:00:00.000Z' }, now)).toBe('soon');
    expect(urgency({ ...base, plannedAt: '2026-10-20T12:00:00.000Z' }, now)).toBeNull();
    expect(urgency({ ...base, plannedAt: null }, now)).toBe('unplanned');
    expect(urgency({ ...base, plannedAt: new Date(now - H).toISOString(), scheduled: { at: 1 } }, now)).toBeNull();
    expect(urgency({ ...base, plannedAt: new Date(now - H).toISOString(), archived: true }, now)).toBeNull();
  });
  it('uses the posting timezone for day boundaries', () => {
    expect(relativeDay('2026-10-10T19:00:00.000Z', 'Asia/Kolkata', now)).toBe('Tomorrow');
    expect(relativeDay('2026-10-10T19:00:00.000Z', 'UTC', now)).toBe('Today');
  });
  it('approved and scheduled overlap; archived excluded; zero results', () => {
    const items = [
      { ...base, id: 'a', stage: 'final_approved', scheduled: { at: 1 }, plannedAt: '2026-12-01T00:00:00Z' },
      { ...base, id: 'b', stage: 'final_approved', plannedAt: '2026-12-01T00:00:00Z' },
      { ...base, id: 'c', stage: 'awaiting_final', plannedAt: '2026-12-01T00:00:00Z' },
      { ...base, id: 'd', stage: 'final_approved', archived: true },
    ];
    const s = summarize(items);
    expect(s).toMatchObject({ approved: 2, scheduled: 1, approvedNotScheduled: 1, wip: 1 });
    expect(summarize([])).toEqual({ approved: 0, wip: 0, soon: 0, scheduled: 0, approvedNotScheduled: 0, overdue: 0 });
  });
  it('client visibility mirrors the server filter', () => {
    expect(clientVisible({ shared: true, archived: false, stage: 'awaiting_reference' })).toBe(true);
    expect(clientVisible({ shared: true, archived: false, stage: 'internal_draft' })).toBe(true);
    expect(clientVisible({ shared: false, archived: false, stage: 'in_production' })).toBe(false);
    expect(clientVisible({ shared: true, archived: true, stage: 'final_approved' })).toBe(false);
  });
});

describe('deep links and validation', () => {
  it('parses email link parameters', () => {
    expect(parseStudioLink('?client=1&studioClient=c1&studioItem=item_9')).toEqual({ item: 'item_9', client: 'c1' });
    expect(parseStudioLink('?deliverable=abc')).toEqual({ item: 'abc', client: null });
    expect(parseStudioLink('?studioItem=../x')).toBeNull();
    expect(parseStudioLink('?studioClient=c1')).toBeNull();
  });
  it('accepts https links only', () => {
    expect(isHttps('https://contoso.sharepoint.com/x')).toBe(true);
    expect(isHttps('http://x.com')).toBe(false);
    expect(isHttps('javascript:alert(1)')).toBe(false);
  });
});

describe('API mapping', () => {
  afterEach(() => vi.restoreAllMocks());
  const setup = (json = {}, ok = true, status = 200) => {
    const fetchMock = vi.fn(async () => ({ ok, status, json: async () => json }));
    vi.stubGlobal('fetch', fetchMock);
    return { fetchMock, api: createStudioApi({ base: '/api', getToken: async () => 'tok' }) };
  };
  it('sends bearer token and exact paths/bodies', async () => {
    const { fetchMock, api } = setup({ deliverable: {} });
    await api.action('c 1', 'i1', { revision: 3, action: 'schedule', link: 'https://x' });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/creative-studio/clients/c%201/deliverables/i1/actions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body)).toEqual({ revision: 3, action: 'schedule', link: 'https://x' });
    await api.send('c1', 'i1', 'internal', { idempotencyKey: 'k', text: 'hi' });
    expect(fetchMock.mock.calls[1][0]).toBe('/api/creative-studio/clients/c1/deliverables/i1/messages/internal');
    await api.saveConfig('c1', { enabled: true });
    expect(fetchMock.mock.calls[2][1].method).toBe('PUT');
    await api.deliveries('c1');
    expect(fetchMock.mock.calls[3][0]).toBe('/api/creative-studio/clients/c1/deliveries');
  });
  it('surfaces server error and status (409)', async () => {
    const { api } = setup({ error: 'This deliverable changed.' }, false, 409);
    await expect(api.update('c', 'i', { revision: 1 })).rejects.toMatchObject({ status: 409, message: 'This deliverable changed.' });
  });
  it('fails closed without a token', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const api = createStudioApi({ base: '/api', getToken: async () => null });
    await expect(api.bootstrap()).rejects.toMatchObject({ status: 401 });
    expect(fetch).not.toHaveBeenCalled();
  });
  it('uses staffCandidates (not raw users) per client and resolves delivery recipients', () => {
    const boot = {
      staffCandidates: [{ id: 'u1', name: 'Asha', clientIds: ['c1'] }, { id: 'u2', name: 'Ravi', clientIds: ['c2'] }],
      owners: [{ id: 'u3', name: 'Meera', clientIds: ['c1'] }],
      approvers: [{ uid: 'x9', name: 'Client Reviewer', clientIds: ['c1'] }],
    };
    expect(staffCandidatesFor(boot, 'c1').map(u => u.id)).toEqual(['u1']);
    expect(staffCandidatesFor({}, 'c1')).toEqual([]);
    const idx = peopleIndex(boot);
    expect(idx.get('x9')).toBe('Client Reviewer');
    expect(idx.get('u3')).toBe('Meera');
  });

  it('maps campaign, repository, and storage-control API endpoints and surfaces error codes', async () => {
    const { fetchMock, api } = setup({ ok: true });
    await api.campaigns('c1');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/creative-studio/clients/c1/campaigns');
    await api.createCampaign('c1', { name: 'Diwali' });
    expect(fetchMock.mock.calls[1]).toMatchObject(['/api/creative-studio/clients/c1/campaigns', { method: 'POST' }]);
    await api.updateCampaign('c1', 'camp1', { revision: 1, archived: true });
    expect(fetchMock.mock.calls[2]).toMatchObject(['/api/creative-studio/clients/c1/campaigns/camp1', { method: 'PATCH' }]);
    await api.repository('c1', { includeTrashed: true });
    expect(fetchMock.mock.calls[3][0]).toBe('/api/creative-studio/clients/c1/repository?includeTrashed=1');
    await api.createRepoLink('c1', { title: 'Deck', url: 'https://example.test/d' });
    expect(fetchMock.mock.calls[4]).toMatchObject(['/api/creative-studio/clients/c1/repository/links', { method: 'POST' }]);
    await api.removeRepoEntry('c1', 'e1', 2);
    expect(fetchMock.mock.calls[5]).toMatchObject(['/api/creative-studio/clients/c1/repository/e1?revision=2', { method: 'DELETE' }]);
    await api.restoreRepoEntry('c1', 'e1', 3);
    expect(fetchMock.mock.calls[6]).toMatchObject(['/api/creative-studio/clients/c1/repository/e1/restore', { method: 'POST' }]);
    await api.storageOverview();
    expect(fetchMock.mock.calls[7][0]).toBe('/api/creative-studio/storage/overview');
    await api.saveStorageSettings({ capacityCapBytes: 524288000 });
    expect(fetchMock.mock.calls[8]).toMatchObject(['/api/creative-studio/storage/settings', { method: 'PUT' }]);
    await api.reconcileStorage();
    expect(fetchMock.mock.calls[9]).toMatchObject(['/api/creative-studio/storage/reconcile', { method: 'POST' }]);
    await api.storageCleanup({ action: 'trash', confirmed: true, items: [] });
    expect(fetchMock.mock.calls[10]).toMatchObject(['/api/creative-studio/storage/cleanup', { method: 'POST' }]);

    const { api: errApi } = setup({ error: 'Cap hit', code: 'CAPACITY_EXCEEDED' }, false, 507);
    await expect(errApi.storageOverview()).rejects.toMatchObject({ status: 507, code: 'CAPACITY_EXCEEDED' });
  });
});

describe('campaigns, repository helpers, and mobile parity', () => {
  it('formats byte sizes and resolves campaigns by client and id', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(null)).toBe('Unknown');
    const boot = { campaigns: { c1: [{ id: 'k1', name: 'Festive', archived: false }] } };
    expect(campaignFor(boot, 'c1', 'k1')?.name).toBe('Festive');
    expect(campaignFor(boot, 'c1', 'missing')).toBeNull();
  });

  it('keeps operational Studio files synced to pmt-mobile without exposing Control Centre settings on mobile', () => {
    const mobileDir = resolve(process.cwd(), '../pmt-mobile/src/lib/creativeStudio');
    expect(existsSync(resolve(mobileDir, 'core.js'))).toBe(true);
    expect(existsSync(resolve(mobileDir, 'CampaignPicker.jsx'))).toBe(true);
    expect(existsSync(resolve(mobileDir, 'StudioRepository.jsx'))).toBe(true);
    expect(existsSync(resolve(mobileDir, 'StudioWorkspace.jsx'))).toBe(true);
    expect(existsSync(resolve(mobileDir, 'StudioStoragePanel.jsx'))).toBe(false);
  });
});
