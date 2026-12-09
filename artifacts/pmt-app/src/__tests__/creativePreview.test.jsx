import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  PLACEMENTS,
  PLACEMENT_BY_ID,
  PREVIEW_PLATFORMS,
  PREVIEW_SPECS,
  SPEC_BY_ID,
  classifyAssetSource,
  computeCropRect,
  computeSafeZoneInsets,
  evaluatePlacementWarnings,
  formatCaptionPreview,
  inferDefaultSpec,
  organizeDeliverableMedia,
  resolveDeliverablePlacements,
  resolveDeviceForPlacement,
} from '../lib/creativeStudio/previewSpecs.js';
import StudioCreativePreview from '../lib/creativeStudio/StudioCreativePreview.jsx';
import StudioAssetViewer from '../lib/creativeStudio/StudioAssetViewer.jsx';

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

  it('keeps previewSpecs.js, StudioAssetViewer.jsx, and StudioCreativePreview.jsx mirrored between desktop and mobile', () => {
    expect(read('../lib/creativeStudio/previewSpecs.js')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/previewSpecs.js'));
    expect(read('../lib/creativeStudio/StudioAssetViewer.jsx')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/StudioAssetViewer.jsx'));
    expect(read('../lib/creativeStudio/StudioCreativePreview.jsx')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/StudioCreativePreview.jsx'));
    expect(read('../lib/creativeStudio/PortalStudio.jsx')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/PortalStudio.jsx'));
    expect(read('../lib/creativeStudio/StudioWorkspace.jsx')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/StudioWorkspace.jsx'));
    expect(read('../lib/creativeStudio/core.js')).toBe(read('../../../pmt-mobile/src/lib/creativeStudio/core.js'));
  });
});

describe('Task 256: Spec-backed Meta, Google Display/YouTube, LinkedIn placements, device locks & source fallbacks', () => {
  it('includes all required Meta, Google Display/YouTube, and LinkedIn placements and excludes Google Search Ads', () => {
    const ids = PLACEMENTS.map(p => p.id);
    for (const required of [
      'meta_ig_feed_square', 'meta_ig_feed_portrait', 'meta_ig_carousel', 'meta_ig_reel', 'meta_ig_story',
      'meta_fb_feed', 'meta_fb_carousel', 'meta_fb_sponsored', 'meta_fb_right_column', 'meta_fb_reel', 'meta_fb_story',
      'google_rda_landscape', 'google_rda_square', 'google_banner_300x250', 'google_banner_728x90', 'google_banner_160x600',
      'yt_shorts', 'yt_instream', 'yt_infeed',
      'li_feed', 'li_carousel', 'li_sponsored',
    ]) {
      expect(ids).toContain(required);
    }
    expect(ids.some(id => /search/i.test(id))).toBe(false);
  });

  it('maps legacy Post, Reel, and Story records cleanly to default placements without mutating records', () => {
    expect(resolveDeliverablePlacements({ type: 'Post', platforms: ['Instagram'] })[0].id).toBe('meta_ig_feed_portrait');
    expect(resolveDeliverablePlacements({ type: 'Reel', platforms: ['Instagram'] })[0].id).toBe('meta_ig_reel');
    expect(resolveDeliverablePlacements({ type: 'Story', platforms: ['Facebook'] })[0].id).toBe('meta_fb_story');
    expect(resolveDeliverablePlacements({ type: 'Post', platforms: ['Google Display'] }).map(p => p.id)).toEqual(['google_rda_landscape', 'google_rda_square']);
    expect(resolveDeliverablePlacements({ type: 'Post', platforms: ['LinkedIn'], adHeadline: 'B2B Ad' })[0].id).toBe('li_sponsored');
  });

  it('locks mobile-only and desktop-only placements while allowing Mobile/Desktop switching on dual-device placements', () => {
    expect(resolveDeviceForPlacement(PLACEMENT_BY_ID.meta_ig_reel, 'desktop')).toEqual({ device: 'mobile', locked: true, lockLabel: 'Mobile only' });
    expect(resolveDeviceForPlacement(PLACEMENT_BY_ID.yt_shorts, 'desktop')).toEqual({ device: 'mobile', locked: true, lockLabel: 'Mobile only' });
    expect(resolveDeviceForPlacement(PLACEMENT_BY_ID.meta_fb_right_column, 'mobile')).toEqual({ device: 'desktop', locked: true, lockLabel: 'Desktop only' });
    expect(resolveDeviceForPlacement(PLACEMENT_BY_ID.google_banner_728x90, 'mobile')).toEqual({ device: 'desktop', locked: true, lockLabel: 'Desktop only' });
    expect(resolveDeviceForPlacement(PLACEMENT_BY_ID.meta_fb_sponsored, 'desktop')).toEqual({ device: 'desktop', locked: false, lockLabel: '' });
    expect(resolveDeviceForPlacement(PLACEMENT_BY_ID.li_sponsored, 'mobile')).toEqual({ device: 'mobile', locked: false, lockLabel: '' });
  });

  it('classifies direct media, alternate previewUrl, SharePoint/OneDrive, and private NAS links honestly', () => {
    expect(classifyAssetSource({ source: 'link', url: 'https://cdn.example.test/a.jpg' }).kind).toBe('direct_image');
    expect(classifyAssetSource({ source: 'link', url: 'https://cdn.example.test/v.mp4' }).kind).toBe('direct_video');

    const alt = classifyAssetSource({
      source: 'link',
      url: 'https://contoso.sharepoint.com/sites/brand/raw.psd',
      previewUrl: 'https://cdn.example.test/preview.png',
    });
    expect(alt.kind).toBe('direct_image');
    expect(alt.usingAlternatePreview).toBe(true);
    expect(alt.effectiveUrl).toBe('https://cdn.example.test/preview.png');

    const sp = classifyAssetSource({ source: 'link', url: 'https://contoso.sharepoint.com/sites/brand/deck.pptx' });
    expect(sp.kind).toBe('sharepoint_auth');

    const nas = classifyAssetSource({ source: 'link', url: 'https://192.168.1.50/share/final.mp4' });
    expect(nas.kind).toBe('nas_private');
    expect(nas.helpText).toContain('cannot be embedded');
  });

  it('flags copy limit, headline limit, and aspect-ratio mismatches via evaluatePlacementWarnings', () => {
    const warnings = evaluatePlacementWarnings(
      PLACEMENT_BY_ID.meta_fb_sponsored,
      { caption: 'x'.repeat(2300), adHeadline: 'A very long headline exceeding Meta 40 character limit', hashtags: [] },
      { width: 1920, height: 1080 }
    );
    const ids = warnings.map(w => w.id);
    expect(ids).toContain('caption_limit');
    expect(ids).toContain('headline_limit');
    expect(ids).toContain('aspect_mismatch');
  });

  it('renders platform mockups, simulation badge, safe zone overlay, client disclaimer, and asset viewer fallback states', () => {
    const item = {
      id: 'd2',
      clientId: 'c1',
      title: 'Q4 Brand Campaign',
      type: 'Post',
      revision: 3,
      platforms: ['Google Display', 'LinkedIn', 'Facebook'],
      placements: ['google_rda_landscape', 'meta_fb_right_column', 'li_sponsored', 'yt_shorts'],
      caption: 'Introducing our Q4 suite',
      description: 'Built for enterprise marketing teams.',
      adHeadline: 'Scale Faster',
      adCta: 'LEARN_MORE',
      displayUrl: 'ethinos.com/q4',
      assets: [
        { id: 'a1', phase: 'final', kind: 'main', source: 'link', url: 'https://cdn.example.test/hero.jpg', label: 'Hero 1.91:1' },
        { id: 'a2', phase: 'reference', kind: 'file', source: 'link', url: 'https://192.168.1.20/nas/brief.mov', label: 'Office NAS clip' },
      ],
    };

    const clientHtml = renderToStaticMarkup(
      <StudioCreativePreview item={item} api={{}} clientName="Ethinos" isClientView={true} isSubmittedSnapshot={true} snapshotPhase="final" />
    );
    expect(clientHtml).toContain('Preview simulation');
    expect(clientHtml).toContain('Submitted final rev 3');
    expect(clientHtml).toContain('spec-based visual simulation');
    expect(clientHtml).toContain('mockup-google_rda_landscape');
    expect(clientHtml).toContain('Scale Faster');
    expect(clientHtml).toContain('Learn More');

    const viewerHtml = renderToStaticMarkup(<StudioAssetViewer item={item} api={{}} isClientView={false} />);
    expect(viewerHtml).toContain('Final (1)');
    expect(viewerHtml).toContain('Reference (1)');
    expect(viewerHtml).toContain('Final asset');
  });
});
