import { describe, expect, it } from 'vitest';
import { pendingActionPhase } from '../lib/creativeStudio/PortalStudio.jsx';

describe('PortalStudio action-needed detection', () => {
  it('identifies reference approval awaiting the signed-in approver', () => {
    const item = {
      stage: 'awaiting_reference',
      approvals: { reference: { status: 'pending', approverUid: 'client-1' } },
    };
    expect(pendingActionPhase(item, 'client-1', false)).toBe('reference');
    expect(pendingActionPhase(item, 'client-2', false)).toBeNull();
    expect(pendingActionPhase(item, null, true)).toBe('reference');
  });

  it('identifies final approval awaiting the signed-in approver', () => {
    const item = {
      stage: 'awaiting_final',
      approvals: {
        reference: { status: 'approved', approverUid: 'client-1' },
        final: { status: 'pending', approverUid: 'client-1' },
      },
    };
    expect(pendingActionPhase(item, 'client-1', false)).toBe('final');
  });

  it('returns null when deliverable is already approved or in production', () => {
    const approved = {
      stage: 'final_approved',
      approvals: { final: { status: 'approved', approverUid: 'client-1' } },
    };
    expect(pendingActionPhase(approved, 'client-1', false)).toBeNull();
  });
});
