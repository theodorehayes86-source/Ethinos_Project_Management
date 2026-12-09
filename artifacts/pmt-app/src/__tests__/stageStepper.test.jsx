import { describe, expect, it } from 'vitest';
import { computeStageSteps } from '../lib/creativeStudio/core.js';

describe('Creative Studio interactive stage stepper', () => {
  it('marks internal_draft as active with 4 remaining upcoming stages', () => {
    const res = computeStageSteps({ stage: 'internal_draft', scheduled: null });
    expect(res.steps.map(s => s.status)).toEqual(['active', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(res.remainingCount).toBe(4);
    expect(res.allDone).toBe(false);
  });

  it('marks awaiting_reference with draft done, reference waiting, and 3 remaining', () => {
    const res = computeStageSteps({ stage: 'awaiting_reference', scheduled: null });
    expect(res.steps.map(s => s.status)).toEqual(['done', 'waiting', 'upcoming', 'upcoming', 'upcoming']);
    expect(res.remainingCount).toBe(3);
    expect(res.activeStep.id).toBe('reference');
    expect(res.activeStep.targetTab).toBe('approvals');
  });

  it('marks changes requested stages with red changes status (X)', () => {
    const refChanges = computeStageSteps({ stage: 'reference_changes', scheduled: null });
    expect(refChanges.steps.map(s => s.status)).toEqual(['done', 'changes', 'upcoming', 'upcoming', 'upcoming']);

    const finalChanges = computeStageSteps({ stage: 'final_changes', scheduled: null });
    expect(finalChanges.steps.map(s => s.status)).toEqual(['done', 'done', 'done', 'changes', 'upcoming']);
    expect(finalChanges.remainingCount).toBe(1);
    expect(finalChanges.activeStep.targetTab).toBe('preview');
  });

  it('marks final_approved unscheduled as ready to schedule and scheduled as allDone', () => {
    const approved = computeStageSteps({ stage: 'final_approved', scheduled: null });
    expect(approved.steps.map(s => s.status)).toEqual(['done', 'done', 'done', 'done', 'active']);
    expect(approved.remainingCount).toBe(0);
    expect(approved.allDone).toBe(false);

    const scheduled = computeStageSteps({ stage: 'final_approved', scheduled: { at: 123 } });
    expect(scheduled.steps.map(s => s.status)).toEqual(['done', 'done', 'done', 'done', 'done']);
    expect(scheduled.allDone).toBe(true);
  });
});
