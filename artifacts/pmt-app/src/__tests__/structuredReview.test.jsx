import { describe, expect, it } from 'vitest';
import { categoriesForDeliverable, guidedFollowUpFor, FEEDBACK_CATEGORIES } from '../lib/creativeStudio/feedbackTaxonomy.js';

describe('Creative Studio Phase 1 structured feedback taxonomy', () => {
  it('shows video/reel categories only for video or reel deliverables and prioritizes them', () => {
    const postCats = categoriesForDeliverable({ type: 'Post', caption: '' });
    expect(postCats.some(c => c.id === 'video_hook')).toBe(false);
    expect(postCats.some(c => c.id === 'social_caption')).toBe(false);

    const reelCats = categoriesForDeliverable({ type: 'Reel', caption: 'Launch day!' });
    expect(reelCats[0].id).toBe('video_hook');
    expect(reelCats.some(c => c.id === 'video_pacing')).toBe(true);
    expect(reelCats.some(c => c.id === 'social_caption')).toBe(true);
  });

  it('shows carousel flow category for Carousel deliverables', () => {
    const cats = categoriesForDeliverable({ type: 'Carousel', caption: 'Swipe through' });
    expect(cats[0].id).toBe('carousel_flow');
  });

  it('provides conditional follow-up prompts for subjective options', () => {
    const visual = FEEDBACK_CATEGORIES.find(c => c.id === 'visual_design');
    const premiumOpt = visual.options.find(o => o.id === 'visual_premium');
    const followUp = guidedFollowUpFor(premiumOpt);
    expect(followUp).toBeTruthy();
    expect(followUp.options).toContain('Typography');
    expect(followUp.options).toContain('Colour palette');
  });
});
