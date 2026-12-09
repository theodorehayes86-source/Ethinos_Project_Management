import { describe, expect, it } from 'vitest';
import {
  evaluateAssetDimensions,
  evaluateAssetSizingForDeliverable,
  evaluatePlacementWarnings,
  PLACEMENT_BY_ID,
} from '../lib/creativeStudio/previewSpecs.js';

describe('Creative Studio asset sizing validation', () => {
  it('flags wrong orientation when uploading landscape media to a vertical Reel or Story', () => {
    const reel = { type: 'Reel', platforms: ['Instagram'] };
    const res = evaluateAssetSizingForDeliverable(reel, { width: 1920, height: 1080 }, 'video');
    expect(res.ok).toBe(false);
    expect(res.warnings.some(w => w.id === 'orientation_mismatch')).toBe(true);
    expect(res.warnings[0].message).toContain('Wrong orientation');
  });

  it('accepts properly sized 9:16 vertical media for a Reel', () => {
    const reel = { type: 'Reel', platforms: ['Instagram'] };
    const res = evaluateAssetSizingForDeliverable(reel, { width: 1080, height: 1920 }, 'video');
    expect(res.ok).toBe(true);
    expect(res.warnings).toHaveLength(0);
  });

  it('flags aspect ratio mismatch and low resolution for a Post', () => {
    const post = { type: 'Post', platforms: ['Instagram'], placements: ['meta_ig_feed_portrait'] };
    const smallWrong = evaluateAssetSizingForDeliverable(post, { width: 400, height: 400 }, 'main');
    expect(smallWrong.ok).toBe(false);
    expect(smallWrong.warnings.some(w => w.id === 'aspect_mismatch')).toBe(true);
    expect(smallWrong.warnings.some(w => w.id === 'low_resolution')).toBe(true);
  });

  it('enforces exact or 2x retina dimensions for fixed Google Display banners', () => {
    const banner = PLACEMENT_BY_ID.google_banner_300x250;
    expect(evaluateAssetDimensions(banner, { width: 300, height: 250 })).toHaveLength(0);
    expect(evaluateAssetDimensions(banner, { width: 600, height: 500 })).toHaveLength(0);
    const wrong = evaluateAssetDimensions(banner, { width: 1080, height: 1080 });
    expect(wrong).toHaveLength(1);
    expect(wrong[0].id).toBe('banner_exact_size');
  });

  it('validates profile photos as square >= 320x320 and surfaces warnings in evaluatePlacementWarnings', () => {
    const placement = PLACEMENT_BY_ID.meta_ig_feed_square;
    const warnings = evaluatePlacementWarnings(placement, { caption: 'Hello' }, { kind: 'profile_photo', width: 200, height: 400 });
    expect(warnings.some(w => w.id === 'profile_aspect')).toBe(true);
    expect(warnings.some(w => w.id === 'profile_low_res')).toBe(true);
  });
});
