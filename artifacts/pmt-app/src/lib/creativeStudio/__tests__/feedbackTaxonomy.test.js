import { describe, it, expect } from 'vitest';
import {
  categoriesForDeliverable,
  computeReviewAnalytics,
  mergeTaxonomyCategories,
} from '../feedbackTaxonomy.js';

describe('Creative Studio Phase 3 taxonomy & analytics', () => {
  it('merges global and client taxonomy overrides (disable + custom options + custom categories)', () => {
    const merged = mergeTaxonomyCategories(
      {
        disabledOptionIds: ['visual_cluttered'],
        customOptions: {
          visual_design: [{ id: 'custom_grid', label: 'Align to 12-col grid' }],
        },
        customCategories: [
          {
            id: 'pharma_legal',
            label: 'Pharma Legal',
            formats: ['all'],
            options: [{ id: 'pharma_disc', label: 'Add medical disclaimer' }],
          },
        ],
      },
      {
        disabledOptionIds: ['visual_minimal'],
        customOptions: {
          visual_design: [{ id: 'client_badge', label: 'Add festival badge' }],
        },
      }
    );

    const visual = merged.find(c => c.id === 'visual_design');
    expect(visual.options.some(o => o.id === 'visual_cluttered')).toBe(false);
    expect(visual.options.some(o => o.id === 'visual_minimal')).toBe(false);
    expect(visual.options.some(o => o.id === 'custom_grid')).toBe(true);
    expect(visual.options.some(o => o.id === 'client_badge')).toBe(true);
    expect(merged.some(c => c.id === 'pharma_legal')).toBe(true);

    const cats = categoriesForDeliverable({ type: 'Post', caption: 'Hello' }, {
      global: { customCategories: [{ id: 'pharma_legal', label: 'Pharma Legal', formats: ['all'], options: [{ id: 'pharma_disc', label: 'Add medical disclaimer' }] }] },
    });
    expect(cats.some(c => c.id === 'pharma_legal')).toBe(true);
  });

  it('computes first-pass approval rate, turnaround hours, resolution counts, and top categories', () => {
    const now = Date.now();
    const items = [
      {
        id: 'd1',
        stage: 'final_approved',
        revision: 1,
        approvals: { final: { status: 'approved', requestedAt: now - 4 * 3600000, decidedAt: now } },
        feedbackRounds: [
          { id: 'r1', reviewAction: 'approved', requiresReReview: false, items: [] },
        ],
      },
      {
        id: 'd2',
        stage: 'final_approved',
        revision: 3,
        approvals: { final: { status: 'approved', requestedAt: now - 8 * 3600000, decidedAt: now } },
        feedbackRounds: [
          // stored newest-first
          { id: 'r3', reviewAction: 'approved', requiresReReview: false, items: [] },
          {
            id: 'r2',
            reviewAction: 'changes_requested',
            requiresReReview: true,
            items: [
              { id: 'f1', categoryId: 'visual_design', categoryLabel: 'Visual Design & Layout', optionId: 'visual_layout', optionLabel: 'Layout needs improvement', resolutionStatus: 'addressed' },
              { id: 'f2', categoryId: 'visual_design', categoryLabel: 'Visual Design & Layout', optionId: 'visual_layout', optionLabel: 'Layout needs improvement', resolutionStatus: 'open' },
              { id: 'f3', categoryId: 'copy_messaging', categoryLabel: 'Copy & Messaging', optionId: 'copy_headline', optionLabel: 'Change headline', resolutionStatus: 'open' },
            ],
          },
        ],
      },
    ];

    const stats = computeReviewAnalytics(items);
    expect(stats.totalDeliverables).toBe(2);
    expect(stats.totalRounds).toBe(3);
    expect(stats.firstPassRate).toBe(50);
    expect(stats.avgRevisionsToApprove).toBe(2);
    expect(stats.avgTurnaroundHours).toBe(6);
    expect(stats.resolutionCounts.open).toBe(2);
    expect(stats.resolutionCounts.addressed).toBe(1);
    expect(stats.topCategories[0].categoryId).toBe('visual_design');
    expect(stats.topCategories[0].count).toBe(2);
    expect(stats.topOptions[0].optionLabel).toBe('Layout needs improvement');
  });
});
