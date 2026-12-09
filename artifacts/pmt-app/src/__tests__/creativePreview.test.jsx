import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PREVIEW_PLATFORMS,
  PREVIEW_SPECS,
  SPEC_BY_ID,
  computeCropRect,
  computeSafeZoneInsets,
  formatCaptionPreview,
  inferDefaultSpec,
  organizeDeliverableMedia,
} from '../lib/creativeStudio/previewSpecs.js';
import StudioCreativePreview from '../lib/creativeStudio/StudioCreativePreview.jsx';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('Creative Studio Meta-first format specs, crop & safe-zone math', () => {
  it('lists Meta platforms (Instagram, Facebook) first and covers all test-kit platforms', () => {
    expect(PREVIEW_PLATFORMS[0].id).toBe('ig');
    expect(PREVIEW_PLATFORMS[1].id).toBe('fb');
    const ids = PREVIEW_PLATFORMS.map(p => p.id);
    for (const id of ['ig', 'fb', 'yt', 'li', 'x', 'pin', 'snap', 'th', 'tt']) {
      expect(ids).toContain(id);
    }
    expect(PREVIEW_SPECS.length).toBeGreaterThanOrEqual(30);
  });

  it('computes exact test-kit safe zones for Stories, Reels, and Shorts/TikTok', () => {
    expect(computeSafeZoneInsets(SPEC_BY_ID['ig_story-image'])).toMatchObject({ topPct: 14, bottomPct: 20, leftPct: 0, rightPct: 0 });
    expect(computeSafeZoneInsets(SPEC_BY_ID.ig_reel)).toMatchObject({ topPct: 14, bottomPct: 35, leftPct: 6, rightPct: 6 });
    expect(computeSafeZoneInsets(SPEC_BY_ID.yt_short)).toMatchObject({ topPct: 12, bottomPct: 30, leftPct: 6, rightPct: 16 });
    expect(computeSafeZoneInsets(SPEC_BY_ID.tt_video)).toMatchObject({ topPct: 12, bottomPct: 30, leftPct: 6, rightPct: 16 });
  });

  it('computes center crop rectangles for 3:4 Profile Grid and 4:5 Feed from 9:16 Reels and 1:1 posts', () => {
    const reelToFeed = computeCropRect(1080, 1920, 4 / 5);
    expect(reelToFeed.cropped).toBe(true);
    expect(reelToFeed.wPct).toBe(100);
    expect(Math.round(reelToFeed.hPct)).toBe(70); // (9/16) / (4/5) = 0.703125

    const squareToGrid = computeCropRect(1080, 1080, 3 / 4);
    expect(squareToGrid.cropped).toBe(true);
    expect(squareToGrid.hPct).toBe(100);
    expect(squareToGrid.wPct).toBe(75);
    expect(squareToGrid.xPct).toBe(12.5);
  });

  it('handles 2,200-char captions, Hindi + emoji Unicode, 125-char truncation, and 30-hashtag limits', () => {
    const caption = 'नमस्ते भारत! 🚀 '.repeat(20);
    const hashtags = Array.from({ length: 30 }, (_, i) => `tag${i + 1}`);
    const out = formatCaptionPreview(caption, hashtags);
    expect(out.isTruncated).toBe(true);
    expect(out.hashtagCount).toBe(30);
    expect(out.overHashtagLimit).toBe(false);
    expect(out.normalizedHashtags[0]).toBe('#tag1');
    expect(out.fullText).toContain('नमस्ते भारत! 🚀');

    const over = formatCaptionPreview('a'.repeat(2250), Array.from({ length: 31 }, (_, i) => `#h${i}`));
    expect(over.overLimit).toBe(true);
    expect(over.overHashtagLimit).toBe(true);
  });

  it('separates custom Reel cover and circular profile photo while sorting carousel slides by slideOrder', () => {
    const { slides, reelCover, profilePhoto } = organizeDeliverableMedia([
      { id: 's3', kind: 'slide', slideOrder: 3 },
      { id: 'cov', kind: 'cover' },
      { id: 's1', kind: 'slide', slideOrder: 1 },
      { id: 'pfp', kind: 'profile_photo' },
      { id: 's2', kind: 'slide', slideOrder: 2 },
    ]);
    expect(reelCover?.id).toBe('cov');
    expect(profilePhoto?.id).toBe('pfp');
    expect(slides.map(s => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('infers sensible default specs for Meta Reels, Stories, Carousels, and LinkedIn PDF carousels', () => {
    expect(inferDefaultSpec({ platforms: ['Instagram'], type: 'Reel', assets: [] }).id).toBe('ig_reel');
    expect(inferDefaultSpec({ platforms: ['Instagram'], type: 'Carousel', assets: [] }).id).toBe('ig_carousel-4x5');
    expect(inferDefaultSpec({ platforms: ['LinkedIn'], type: 'Document', assets: [{ mediaKind: 'pdf' }] }).id).toBe('li_document-carousel');
  });

  it('renders staff internal slide notes in team view and NEVER in client view', () => {
    const item = {
      id: 'd1',
      clientId: 'c1',
      type: 'Carousel',
      platforms: ['Instagram'],
      previewSpecId: 'ig_carousel-4x5',
      caption: 'Diwali launch caption ✨',
      hashtags: ['#Diwali', '#Ethinos'],
      assets: [
        { id: 'a1', kind: 'slide', source: 'link', url: 'https://example.test/s1.png', label: 'Slide 1', slideOrder: 1, altText: 'Festive lamp', slideNote: 'SECRET_STAFF_NOTE' },
        { id: 'a2', kind: 'slide', source: 'link', url: 'https://example.test/s2.png', label: 'Slide 2', slideOrder: 2 },
      ],
    };
    const staffHtml = renderToStaticMarkup(<StudioCreativePreview item={item} api={{}} clientName="Acme" isClientView={false} />);
    expect(staffHtml).toContain('SECRET_STAFF_NOTE');
    expect(staffHtml).toContain('Festive lamp');
    expect(staffHtml).toContain('1 / 2');

    const clientHtml = renderToStaticMarkup(<StudioCreativePreview item={item} api={{}} clientName="Acme" isClientView={true} />);
    expect(clientHtml).not.toContain('SECRET_STAFF_NOTE');
    expect(clientHtml).toContain('Festive lamp');
  });

  it('keeps previewSpecs.js and StudioCreativePreview.jsx mirrored between desktop and mobile', () => {
    expect(read('../lib/creativeStudio/previewSpecs.js')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/previewSpecs.js'));
    expect(read('../lib/creativeStudio/StudioCreativePreview.jsx')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/StudioCreativePreview.jsx'));
  });
});
