import { describe, expect, it } from 'vitest';
import {
  ALWAYS_ON_CAMPAIGN_ID,
  ALWAYS_ON_CAMPAIGN_LABEL,
  applyCampaignDefaultsToForm,
  campaignFor,
  groupDeliverablesByCampaign,
} from '../lib/creativeStudio/core.js';
import { groupRepoByCampaign } from '../lib/creativeStudio/StudioRepository.jsx';

describe('Creative Studio campaign-wide helpers', () => {
  it('resolves Always-on / Brand-wide via campaignFor', () => {
    const info = campaignFor({ campaigns: {} }, 'c1', ALWAYS_ON_CAMPAIGN_ID);
    expect(info).toMatchObject({
      id: ALWAYS_ON_CAMPAIGN_ID,
      name: ALWAYS_ON_CAMPAIGN_LABEL,
      isAlwaysOn: true,
      archived: false,
    });
  });

  it('applies campaign defaults to empty fields by default and overwrites when requested', () => {
    const defaults = {
      platforms: ['Instagram', 'Facebook'],
      hashtags: ['#Diwali2026', '#Acme'],
      previewSpecId: 'ig_reel',
      profileHandle: '@acme',
      profileName: 'Acme India',
    };
    const initial = {
      platforms: ['LinkedIn'],
      hashtagsText: '',
      previewSpecId: '',
      profileHandle: '@existing',
      profileName: '',
    };

    const filled = applyCampaignDefaultsToForm(initial, defaults, { overwrite: false });
    expect(filled.platforms).toEqual(['LinkedIn']);
    expect(filled.hashtagsText).toBe('#Diwali2026 #Acme');
    expect(filled.previewSpecId).toBe('ig_reel');
    expect(filled.profileHandle).toBe('@existing');
    expect(filled.profileName).toBe('Acme India');

    const overwritten = applyCampaignDefaultsToForm(initial, defaults, { overwrite: true });
    expect(overwritten.platforms).toEqual(['Instagram', 'Facebook']);
    expect(overwritten.profileHandle).toBe('@acme');
  });

  it('groups deliverables by campaign with status counts and sorts active -> always-on -> archived -> unassigned', () => {
    const boot = {
      campaigns: {
        c1: [
          { id: 'camp1', name: 'Diwali Launch', archived: false, defaults: { platforms: ['Instagram'] } },
          { id: 'campOld', name: 'Old 2025', archived: true },
        ],
      },
    };
    const items = [
      { id: 'd1', clientId: 'c1', campaignId: null, stage: 'internal_draft', shared: false, archived: false },
      { id: 'd2', clientId: 'c1', campaignId: 'campOld', stage: 'final_approved', shared: true, archived: false },
      { id: 'd3', clientId: 'c1', campaignId: ALWAYS_ON_CAMPAIGN_ID, stage: 'awaiting_final', shared: true, archived: false },
      { id: 'd4', clientId: 'c1', campaignId: 'camp1', stage: 'final_approved', shared: true, scheduled: { at: 1 }, archived: false },
      { id: 'd5', clientId: 'c1', campaignId: 'camp1', stage: 'internal_draft', shared: false, archived: false },
    ];
    const groups = groupDeliverablesByCampaign(items, boot, { c1: 'Acme' });
    expect(groups.map(g => g.campaignId)).toEqual(['camp1', ALWAYS_ON_CAMPAIGN_ID, 'campOld', null]);
    expect(groups[0].counts).toMatchObject({ total: 2, draft: 1, approved: 1, scheduled: 1, shared: 1 });
    expect(groups[1].campaignName).toBe(ALWAYS_ON_CAMPAIGN_LABEL);
    expect(groups[1].counts).toMatchObject({ total: 1, review: 1, shared: 1 });
  });

  it('groups repository entries with Always-on ranked after active campaigns and before archived/unassigned', () => {
    const campaignsByClient = {
      c1: [
        { id: 'camp1', name: 'Launch', archived: false },
        { id: 'campOld', name: 'Archive', archived: true },
      ],
    };
    const entries = [
      { id: 'r1', clientId: 'c1', campaignId: null, title: 'Legacy' },
      { id: 'r2', clientId: 'c1', campaignId: ALWAYS_ON_CAMPAIGN_ID, title: 'Brand Guidelines' },
      { id: 'r3', clientId: 'c1', campaignId: 'camp1', title: 'Launch Deck' },
      { id: 'r4', clientId: 'c1', campaignId: 'campOld', title: 'Old Deck' },
    ];
    const groups = groupRepoByCampaign(entries, campaignsByClient, new Map([['c1', 'Acme']]));
    expect(groups.map(g => g.campaignId)).toEqual(['camp1', ALWAYS_ON_CAMPAIGN_ID, 'campOld', null]);
    expect(groups[1].campaignName).toBe(ALWAYS_ON_CAMPAIGN_LABEL);
    expect(groups[1].isAlwaysOn).toBe(true);
  });
});
