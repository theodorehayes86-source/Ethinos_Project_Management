import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PLACEHOLDER_MEANINGS } from '../lib/creativeStudio/StudioControlPanel.jsx';

describe('Creative Studio email variables and deadline input', () => {
  it('explains each live email variable', () => {
    expect(PLACEHOLDER_MEANINGS).toEqual({
      '{{recipientName}}': 'Recipient first and last name', '{{firstName}}': 'Recipient first name', '{{lastName}}': 'Recipient last name',
      '{{client}}': 'Client company name', '{{post}}': 'Post name', '{{date}}': 'Posting date',
      '{{type}}': 'Story, Reel or Post', '{{deadline}}': 'Deadline time and date',
    });
  });
  it('keeps deadline editing and the variable legend intact', () => {
    const controlDesktop = readFileSync(new URL('../lib/creativeStudio/StudioControlPanel.jsx', import.meta.url), 'utf8');
    const controlMobile = readFileSync(new URL('../../../pmt-mobile/src/lib/creativeStudio/StudioControlPanel.jsx', import.meta.url), 'utf8');
    expect(controlMobile).toBe(controlDesktop);
    expect(controlDesktop).toContain('Send time, timezone and cadence apply to both reminders.');
    expect(controlDesktop).toContain('Variables are replaced with the client and post details when the email is sent.');

    const wsDesktop = readFileSync(new URL('../lib/creativeStudio/StudioWorkspace.jsx', import.meta.url), 'utf8');
    expect(wsDesktop).toContain('data-testid="input-due-time" type="time"');
    expect(wsDesktop).toContain('productionDueTime: f.productionDueDate && f.productionDueTime ? f.productionDueTime : null');
  });
});
