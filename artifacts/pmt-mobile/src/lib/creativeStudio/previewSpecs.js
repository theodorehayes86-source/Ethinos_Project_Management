// Creative Studio format catalog, safe-zone math, crop calculators & caption preview helpers.
// Matches docs/creative-preview-test-kit.html (Meta-first: Instagram & Facebook, plus YouTube, LinkedIn, X, Pinterest, Snapchat, Threads, TikTok).
// Duplicated in pmt-mobile; keep in sync.

export const PREVIEW_PLATFORMS = [
  { id: 'ig', label: 'Instagram', phase: 'meta', platformName: 'Instagram', badge: 'Meta' },
  { id: 'fb', label: 'Facebook', phase: 'meta', platformName: 'Facebook', badge: 'Meta' },
  { id: 'yt', label: 'YouTube', phase: 'extended', platformName: 'YouTube', badge: 'Video' },
  { id: 'li', label: 'LinkedIn', phase: 'extended', platformName: 'LinkedIn', badge: 'B2B' },
  { id: 'x', label: 'X', phase: 'extended', platformName: 'X', badge: 'Social' },
  { id: 'pin', label: 'Pinterest', phase: 'extended', platformName: 'Pinterest', badge: 'Visual' },
  { id: 'snap', label: 'Snapchat', phase: 'extended', platformName: 'Snapchat', badge: 'Vertical' },
  { id: 'th', label: 'Threads', phase: 'extended', platformName: 'Threads', badge: 'Meta' },
  { id: 'tt', label: 'TikTok', phase: 'extended', platformName: 'TikTok', badge: 'Short' },
];

export const SAFE_ZONES = {
  story: { topPct: 14, bottomPct: 20, leftPct: 0, rightPct: 0, label: 'Story safe zone (14% top, 20% bottom)' },
  reel: { topPct: 14, bottomPct: 35, leftPct: 6, rightPct: 6, label: 'Reel safe zone (14% top, 35% bottom, 6% sides)' },
  short: { topPct: 12, bottomPct: 30, leftPct: 6, rightPct: 16, label: 'Short / TikTok safe zone (12% top, 30% bottom, 16% right rail)' },
};

export const PREVIEW_SPECS = [
  // ---- Instagram (Meta first) ----
  { id: 'ig_post-4x5', platform: 'ig', label: 'Feed Portrait (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: ['grid3x4'], note: 'Recommended portrait feed post. Crops to 3:4 on Profile Grid.' },
  { id: 'ig_post-3x4', platform: 'ig', label: 'Feed Vertical (3:4)', w: 1080, h: 1440, ratio: '3:4', kind: 'image', mode: 'feed', crops: [], note: 'Native 3:4 vertical feed & profile grid match.' },
  { id: 'ig_post-1x1', platform: 'ig', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: ['grid3x4'], note: 'Square feed post. Center-crops to 3:4 on Profile Grid.' },
  { id: 'ig_post-landscape', platform: 'ig', label: 'Feed Landscape (1.91:1)', w: 1080, h: 566, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: ['grid3x4'], note: 'Wide landscape post. Crops heavily on 3:4 Profile Grid.' },
  { id: 'ig_post-video-4x5', platform: 'ig', label: 'Feed Video (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'video', mode: 'feed', crops: ['grid3x4'], note: '4:5 feed video (MP4/WebM).' },
  { id: 'ig_carousel-4x5', platform: 'ig', label: 'Carousel Portrait (4:5, up to 20)', w: 1080, h: 1350, ratio: '4:5', kind: 'carousel', mode: 'feed', maxSlides: 20, crops: ['grid3x4'], note: 'Up to 20 mixed image + video slides.' },
  { id: 'ig_carousel-1x1', platform: 'ig', label: 'Carousel Square (1:1, up to 20)', w: 1080, h: 1080, ratio: '1:1', kind: 'carousel', mode: 'feed', maxSlides: 20, crops: ['grid3x4'], note: 'Square carousel up to 20 slides.' },
  { id: 'ig_reel', platform: 'ig', label: 'Reel (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'reel', crops: ['feed4x5', 'grid3x4'], note: 'Keep text clear of top 14%, bottom 35%, and 6% sides. Crops to 4:5 in Feed and 3:4 on Grid.' },
  { id: 'ig_reel-cover', platform: 'ig', label: 'Reel Cover (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'reel', safeZone: 'reel', crops: ['feed4x5', 'grid3x4'], note: 'Custom Reel cover shown in Feed (4:5) and Profile Grid (3:4).' },
  { id: 'ig_story-image', platform: 'ig', label: 'Story Image (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'story', safeZone: 'story', crops: [], note: 'Keep focal text inside 14% top and 20% bottom safe zone.' },
  { id: 'ig_story-video', platform: 'ig', label: 'Story Video (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'story', safeZone: 'story', crops: [], note: 'Full-screen 9:16 vertical Story video.' },
  { id: 'ig_profile-photo', platform: 'ig', label: 'Profile Photo (1:1 Circle)', w: 320, h: 320, ratio: '1:1', kind: 'image', mode: 'profile', circle: true, crops: [], note: 'Circular crop mask at 320×320.' },

  // ---- Facebook (Meta first) ----
  { id: 'fb_post-4x5', platform: 'fb', label: 'Feed Portrait (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: [], note: 'Portrait Facebook feed image.' },
  { id: 'fb_post-1x1', platform: 'fb', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'Square Facebook feed image.' },
  { id: 'fb_link-landscape', platform: 'fb', label: 'Link / Landscape (1.91:1)', w: 1200, h: 628, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: [], note: 'Standard 1200×628 link preview & landscape post.' },
  { id: 'fb_video-16x9', platform: 'fb', label: 'Video (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Widescreen 16:9 Facebook feed video.' },
  { id: 'fb_story-image', platform: 'fb', label: 'Story (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'story', safeZone: 'story', crops: [], note: 'Facebook Story 9:16 with top 14% / bottom 20% UI clearance.' },
  { id: 'fb_reel', platform: 'fb', label: 'Reel (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'reel', crops: [], note: 'Facebook Reel 9:16 with safe-zone overlays.' },
  { id: 'fb_page-cover', platform: 'fb', label: 'Page Cover (851×315)', w: 851, h: 315, ratio: '2.7:1', kind: 'image', mode: 'cover', mobileSafeWidthPct: 75, crops: ['fbMobileCover'], note: 'Desktop shows full 851×315; Mobile crops ~12.5% from each side.' },
  { id: 'fb_profile-photo', platform: 'fb', label: 'Profile Photo (1:1 Circle)', w: 320, h: 320, ratio: '1:1', kind: 'image', mode: 'profile', circle: true, crops: [], note: 'Circular Facebook Page avatar.' },

  // ---- YouTube ----
  { id: 'yt_video-16x9', platform: 'yt', label: 'Video (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Standard 16:9 YouTube video.' },
  { id: 'yt_short', platform: 'yt', label: 'Short (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'short', crops: [], note: 'Keep clear of right-side action rail (16%) and bottom 30%.' },
  { id: 'yt_thumbnail', platform: 'yt', label: 'Thumbnail (16:9, <2 MB)', w: 1280, h: 720, ratio: '16:9', kind: 'image', mode: 'feed', maxThumbnailBytes: 2 * 1024 * 1024, crops: [], note: 'YouTube enforces a 2 MB maximum for custom thumbnails.' },

  // ---- LinkedIn ----
  { id: 'li_image-landscape', platform: 'li', label: 'Feed Landscape (1.91:1)', w: 1200, h: 627, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: [], note: 'LinkedIn landscape feed post.' },
  { id: 'li_image-1x1', platform: 'li', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'LinkedIn square post.' },
  { id: 'li_image-vertical', platform: 'li', label: 'Feed Vertical (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: [], note: 'LinkedIn vertical 4:5 image.' },
  { id: 'li_document-carousel', platform: 'li', label: 'PDF Document Carousel (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'pdf', mode: 'document', crops: [], note: 'Multi-page PDF rendered as a swipeable LinkedIn document carousel.' },
  { id: 'li_video-16x9', platform: 'li', label: 'Video Landscape (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Widescreen LinkedIn video.' },
  { id: 'li_video-vertical', platform: 'li', label: 'Video Vertical (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', crops: [], note: 'Vertical LinkedIn video.' },

  // ---- X ----
  { id: 'x_image-16x9', platform: 'x', label: 'Feed Image (16:9)', w: 1600, h: 900, ratio: '16:9', kind: 'image', mode: 'feed', crops: [], note: 'Single-image 16:9 X post.' },
  { id: 'x_image-1x1', platform: 'x', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'Square X post.' },
  { id: 'x_video-16x9', platform: 'x', label: 'Video (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Widescreen X video.' },
  { id: 'x_header', platform: 'x', label: 'Profile Header (3:1)', w: 1500, h: 500, ratio: '3:1', kind: 'image', mode: 'cover', mobileSafeWidthPct: 82, crops: [], note: 'Profile banner 1500×500.' },

  // ---- Pinterest ----
  { id: 'pin_standard', platform: 'pin', label: 'Standard Pin (2:3)', w: 1000, h: 1500, ratio: '2:3', kind: 'image', mode: 'feed', crops: [], note: 'Classic 2:3 vertical Pin.' },
  { id: 'pin_video', platform: 'pin', label: 'Video Pin (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', crops: [], note: 'Vertical 9:16 video Pin.' },

  // ---- Snapchat ----
  { id: 'snap_story-image', platform: 'snap', label: 'Story Image (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'story', safeZone: 'story', crops: [], note: 'Snapchat Story with top 14% / bottom 20% UI clearance.' },
  { id: 'snap_video', platform: 'snap', label: 'Spotlight / Story Video (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'story', safeZone: 'story', crops: [], note: 'Full-screen 9:16 Snapchat video.' },

  // ---- Threads ----
  { id: 'th_post-4x5', platform: 'th', label: 'Post Portrait (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: [], note: 'Threads 4:5 portrait image.' },
  { id: 'th_carousel-4x5', platform: 'th', label: 'Carousel (4:5, up to 10)', w: 1080, h: 1350, ratio: '4:5', kind: 'carousel', mode: 'feed', maxSlides: 10, crops: [], note: 'Threads carousel up to 10 slides.' },

  // ---- TikTok ----
  { id: 'tt_video', platform: 'tt', label: 'Video (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'short', crops: [], note: 'TikTok 9:16 vertical video with right rail (16%) and bottom caption (30%) clearance.' },
];

export const SPEC_BY_ID = Object.fromEntries(PREVIEW_SPECS.map(s => [s.id, s]));

export function specsForPlatform(platformId) {
  return PREVIEW_SPECS.filter(s => s.platform === platformId);
}

/** Compute centered crop rectangle percentages when fitting srcW×srcH into targetRatio (width/height). */
export function computeCropRect(srcW, srcH, targetRatio) {
  if (!srcW || !srcH || !targetRatio || srcW <= 0 || srcH <= 0) {
    return { xPct: 0, yPct: 0, wPct: 100, hPct: 100, cropped: false };
  }
  const srcRatio = srcW / srcH;
  if (Math.abs(srcRatio - targetRatio) < 0.01) {
    return { xPct: 0, yPct: 0, wPct: 100, hPct: 100, cropped: false };
  }
  if (srcRatio > targetRatio) {
    // Source is wider than target -> crop left/right
    const wPct = Math.min(100, (targetRatio / srcRatio) * 100);
    return { xPct: (100 - wPct) / 2, yPct: 0, wPct, hPct: 100, cropped: true };
  }
  // Source is taller than target -> crop top/bottom
  const hPct = Math.min(100, (srcRatio / targetRatio) * 100);
  return { xPct: 0, yPct: (100 - hPct) / 2, wPct: 100, hPct, cropped: true };
}

export function computeSafeZoneInsets(spec) {
  if (!spec?.safeZone || !SAFE_ZONES[spec.safeZone]) {
    return { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0, label: '' };
  }
  return SAFE_ZONES[spec.safeZone];
}

/** Format caption + hashtags with Instagram 2,200-char & 30-hashtag limits, preserving Hindi/Unicode/emoji. */
export function formatCaptionPreview(caption = '', hashtags = [], { limit = 2200, truncateAt = 125, maxHashtags = 30 } = {}) {
  const cleanCaption = String(caption || '').trim();
  const normalizedHashtags = (Array.isArray(hashtags) ? hashtags : [])
    .map(t => String(t || '').trim())
    .filter(Boolean)
    .map(t => (t.startsWith('#') ? t : `#${t}`));
  const hashtagBlock = normalizedHashtags.join(' ');
  const fullText = [cleanCaption, hashtagBlock].filter(Boolean).join('\n\n');
  const codePoints = Array.from(fullText);
  const charCount = codePoints.length;
  const isTruncated = charCount > truncateAt;
  const truncatedText = isTruncated ? `${codePoints.slice(0, truncateAt).join('').trimEnd()}…` : fullText;
  return {
    fullText,
    truncatedText,
    isTruncated,
    charCount,
    limit,
    overLimit: charCount > limit,
    hashtagCount: normalizedHashtags.length,
    maxHashtags,
    overHashtagLimit: normalizedHashtags.length > maxHashtags,
    normalizedHashtags,
  };
}

/** Separate carousel/primary slides from special assets (custom Reel cover, circular profile photo). */
export function organizeDeliverableMedia(assets = []) {
  const list = Array.isArray(assets) ? assets : [];
  const profilePhoto = list.find(a => a.kind === 'profile_photo') || null;
  const reelCover = list.find(a => a.kind === 'cover') || null;
  const media = list
    .filter(a => a.kind !== 'profile_photo' && a.kind !== 'cover')
    .slice()
    .sort((a, b) => {
      const ao = typeof a.slideOrder === 'number' ? a.slideOrder : Number.MAX_SAFE_INTEGER;
      const bo = typeof b.slideOrder === 'number' ? b.slideOrder : Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return Number(a.updatedAt ?? 0) - Number(b.updatedAt ?? 0);
    });
  return { slides: media, reelCover, profilePhoto };
}

/** Pick the best initial spec for a deliverable based on previewSpecId, platforms, type, and assets. */
export function inferDefaultSpec(item) {
  if (item?.previewSpecId && SPEC_BY_ID[item.previewSpecId]) {
    return SPEC_BY_ID[item.previewSpecId];
  }
  const platforms = Array.isArray(item?.platforms) ? item.platforms : [];
  const type = String(item?.type || 'Post');
  const assets = Array.isArray(item?.assets) ? item.assets : [];
  const hasPdf = assets.some(a => a.mediaKind === 'pdf' || a.kind === 'document' || /\.pdf(\?|$)/i.test(a.url || ''));
  const hasVideo = assets.some(a => a.mediaKind === 'video' || a.kind === 'video');
  const slideCount = assets.filter(a => a.kind === 'slide').length;

  // Meta first when Instagram or Facebook is present (or no platform set)
  if (!platforms.length || platforms.includes('Instagram')) {
    if (type === 'Reel') return SPEC_BY_ID.ig_reel;
    if (type === 'Story') return hasVideo ? SPEC_BY_ID['ig_story-video'] : SPEC_BY_ID['ig_story-image'];
    if (type === 'Carousel' || slideCount > 1) return SPEC_BY_ID['ig_carousel-4x5'];
    if (hasVideo) return SPEC_BY_ID['ig_post-video-4x5'];
    return SPEC_BY_ID['ig_post-4x5'];
  }
  if (platforms.includes('Facebook')) {
    if (type === 'Reel') return SPEC_BY_ID.fb_reel;
    if (type === 'Story') return SPEC_BY_ID['fb_story-image'];
    if (hasVideo || type === 'Video') return SPEC_BY_ID['fb_video-16x9'];
    return SPEC_BY_ID['fb_post-4x5'];
  }
  if (platforms.includes('LinkedIn')) {
    if (hasPdf || type === 'Document') return SPEC_BY_ID['li_document-carousel'];
    if (hasVideo || type === 'Video') return SPEC_BY_ID['li_video-16x9'];
    return SPEC_BY_ID['li_image-vertical'];
  }
  if (platforms.includes('YouTube Shorts') || platforms.includes('YouTube')) {
    if (type === 'Reel' || type === 'Story' || platforms.includes('YouTube Shorts')) return SPEC_BY_ID.yt_short;
    return SPEC_BY_ID['yt_video-16x9'];
  }
  if (platforms.includes('TikTok')) return SPEC_BY_ID.tt_video;
  if (platforms.includes('Threads')) return slideCount > 1 ? SPEC_BY_ID['th_carousel-4x5'] : SPEC_BY_ID['th_post-4x5'];
  if (platforms.includes('X')) return hasVideo ? SPEC_BY_ID['x_video-16x9'] : SPEC_BY_ID['x_image-16x9'];
  if (platforms.includes('Pinterest')) return hasVideo ? SPEC_BY_ID.pin_video : SPEC_BY_ID.pin_standard;
  if (platforms.includes('Snapchat')) return hasVideo ? SPEC_BY_ID.snap_video : SPEC_BY_ID['snap_story-image'];
  return SPEC_BY_ID['ig_post-4x5'];
}

export function isDirectImageUrl(url) {
  return typeof url === 'string' && /^https:\/\/.+\.(png|jpe?g|webp|gif)(\?.*)?$/i.test(url);
}
export function isDirectVideoUrl(url) {
  return typeof url === 'string' && /^https:\/\/.+\.(mp4|webm|mov)(\?.*)?$/i.test(url);
}
