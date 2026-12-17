// Creative Studio spec-backed placement catalog, safe-zone math, source-access classifier,
// crop calculators & caption preview helpers.
// Grounded in official Meta Ads Guide, Google Ads Display & YouTube specs, and LinkedIn Marketing Solutions specs.
// Duplicated in pmt-mobile; keep in sync.

export const PREVIEW_PLATFORMS = [
  { id: 'ig', label: 'Instagram', phase: 'meta', platformName: 'Instagram', badge: 'Meta' },
  { id: 'fb', label: 'Facebook', phase: 'meta', platformName: 'Facebook', badge: 'Meta' },
  { id: 'gdn', label: 'Google Display', phase: 'google', platformName: 'Google Display', badge: 'Google' },
  { id: 'yt', label: 'YouTube', phase: 'google', platformName: 'YouTube', badge: 'Google' },
  { id: 'li', label: 'LinkedIn', phase: 'linkedin', platformName: 'LinkedIn', badge: 'LinkedIn' },
  { id: 'x', label: 'X', phase: 'extended', platformName: 'X', badge: 'Social' },
  { id: 'pin', label: 'Pinterest', phase: 'extended', platformName: 'Pinterest', badge: 'Visual' },
  { id: 'snap', label: 'Snapchat', phase: 'extended', platformName: 'Snapchat', badge: 'Vertical' },
  { id: 'th', label: 'Threads', phase: 'extended', platformName: 'Threads', badge: 'Meta' },
  { id: 'tt', label: 'TikTok', phase: 'extended', platformName: 'TikTok', badge: 'Short' },
];

export const PLACEMENT_GROUPS = [
  { id: 'meta_instagram', label: 'Meta — Instagram', shortLabel: 'Instagram', platform: 'Instagram' },
  { id: 'meta_facebook', label: 'Meta — Facebook', shortLabel: 'Facebook', platform: 'Facebook' },
  { id: 'google_youtube', label: 'Google Display & YouTube', shortLabel: 'Google / YouTube', platform: 'Google Display' },
  { id: 'linkedin', label: 'LinkedIn', shortLabel: 'LinkedIn', platform: 'LinkedIn' },
  { id: 'x_social', label: 'X (Twitter)', shortLabel: 'X', platform: 'X' },
];

export const CTA_OPTIONS = [
  { id: 'LEARN_MORE', label: 'Learn More' },
  { id: 'SHOP_NOW', label: 'Shop Now' },
  { id: 'SIGN_UP', label: 'Sign Up' },
  { id: 'DOWNLOAD', label: 'Download' },
  { id: 'GET_QUOTE', label: 'Get Quote' },
  { id: 'CONTACT_US', label: 'Contact Us' },
  { id: 'BOOK_NOW', label: 'Book Now' },
  { id: 'APPLY_NOW', label: 'Apply Now' },
  { id: 'SUBSCRIBE', label: 'Subscribe' },
  { id: 'WATCH_MORE', label: 'Watch More' },
  { id: 'SEND_MESSAGE', label: 'Send Message' },
  { id: 'INSTALL_NOW', label: 'Install Now' },
  { id: 'VISIT_SITE', label: 'Visit Site' },
  { id: 'GET_OFFER', label: 'Get Offer' },
  { id: 'ORDER_NOW', label: 'Order Now' },
];

export const CTA_LABELS = Object.fromEntries(CTA_OPTIONS.map(c => [c.id, c.label]));

export const SAFE_ZONES = {
  story: { topPct: 14, bottomPct: 20, leftPct: 0, rightPct: 0, label: 'Story safe zone (14% top, 20% bottom)' },
  reel: { topPct: 14, bottomPct: 35, leftPct: 6, rightPct: 6, label: 'Reel safe zone (14% top, 35% bottom, 6% sides)' },
  short: { topPct: 12, bottomPct: 30, leftPct: 6, rightPct: 16, label: 'Shorts safe zone (12% top, 30% bottom, 16% right rail)' },
  yt_channel_banner: { topPct: 35.3, bottomPct: 35.3, leftPct: 19.8, rightPct: 19.8, desktopStripTopPct: 35.3, desktopStripBottomPct: 35.3, label: 'YouTube all-device safe area (1546×423) & desktop strip (2560×423)' },
  meta_fb_page_cover: { topPct: 0, bottomPct: 0, leftPct: 12.4, rightPct: 12.4, label: 'Facebook Page Cover mobile safe crop (640×315 centered)' },
  meta_fb_group_cover: { topPct: 11.3, bottomPct: 11.3, leftPct: 0, rightPct: 0, label: 'Facebook Group Cover center vertical safe area (1640×662)' },
  x_header_banner: { topPct: 14, bottomPct: 14, leftPct: 0, rightPct: 0, avatarZone: true, label: 'X Profile Header safe area (1500×360) + bottom-left avatar overlap' },
};

// Canonical API-ready placement registry (Meta, Google Display/YouTube, LinkedIn).
// Google Search Ads are explicitly excluded.
export const PLACEMENTS = [
  // ---- Meta — Instagram ----
  {
    id: 'meta_ig_feed_portrait', group: 'meta_instagram', channel: 'instagram', platform: 'Instagram',
    label: 'Instagram Feed (4:5)', shortLabel: 'IG Feed 4:5',
    w: 1080, h: 1350, ratio: '4:5', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false,
    captionLimit: 2200, foldMobile: 125, foldDesktop: 125, maxHashtags: 30, headlineLimit: 40,
    crops: ['grid3x4'],
    note: 'Instagram Feed portrait (4:5). Truncates caption around 125 characters; center-crops to 3:4 on profile grid.',
  },
  {
    id: 'meta_ig_feed_square', group: 'meta_instagram', channel: 'instagram', platform: 'Instagram',
    label: 'Instagram Feed (1:1)', shortLabel: 'IG Feed 1:1',
    w: 1080, h: 1080, ratio: '1:1', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false,
    captionLimit: 2200, foldMobile: 125, foldDesktop: 125, maxHashtags: 30, headlineLimit: 40,
    crops: ['grid3x4'],
    note: 'Instagram Feed square (1:1). Truncates caption around 125 characters; center-crops to 3:4 on profile grid.',
  },
  {
    id: 'meta_ig_carousel', group: 'meta_instagram', channel: 'instagram', platform: 'Instagram',
    label: 'Instagram Carousel', shortLabel: 'IG Carousel',
    w: 1080, h: 1350, ratio: '4:5', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'carousel', maxSlides: 20, adCapable: true, sponsored: false,
    captionLimit: 2200, foldMobile: 125, foldDesktop: 125, maxHashtags: 30, headlineLimit: 40,
    crops: ['grid3x4'],
    note: 'Instagram multi-slide Carousel (up to 20 mixed image/video slides) with slide counter and dots.',
  },
  {
    id: 'meta_ig_reel', group: 'meta_instagram', channel: 'instagram', platform: 'Instagram',
    label: 'Instagram Reel (9:16)', shortLabel: 'IG Reel',
    w: 1080, h: 1920, ratio: '9:16', devices: ['mobile'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false, safeZone: 'reel',
    captionLimit: 2200, foldMobile: 72, foldDesktop: 72, maxHashtags: 30, headlineLimit: 40,
    crops: ['feed4x5', 'grid3x4'],
    note: 'Mobile-only 9:16 Instagram Reel. Keep key text/logos clear of top 14%, bottom 35%, and right action rail.',
  },
  {
    id: 'meta_ig_story', group: 'meta_instagram', channel: 'instagram', platform: 'Instagram',
    label: 'Instagram Story (9:16)', shortLabel: 'IG Story',
    w: 1080, h: 1920, ratio: '9:16', devices: ['mobile'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false, safeZone: 'story',
    captionLimit: 2200, foldMobile: 90, foldDesktop: 90, maxHashtags: 30, headlineLimit: 40,
    crops: [],
    note: 'Mobile-only 9:16 Instagram Story. Keep focal text clear of top 14% header and bottom 20% reply/CTA bar.',
  },

  // ---- Meta — Facebook ----
  {
    id: 'meta_fb_feed', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Feed Post', shortLabel: 'FB Feed',
    w: 1200, h: 630, ratio: '1.91:1', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false,
    captionLimit: 63206, foldMobile: 125, foldDesktop: 250, headlineLimit: 40, descriptionLimit: 30,
    crops: [],
    note: 'Facebook Feed post (image, video, or link card). Copy sits above media; folds around 125 chars on mobile.',
  },
  {
    id: 'meta_fb_carousel', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Carousel', shortLabel: 'FB Carousel',
    w: 1080, h: 1080, ratio: '1:1', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'carousel', maxSlides: 10, adCapable: true, sponsored: false,
    captionLimit: 63206, foldMobile: 125, foldDesktop: 250, headlineLimit: 40, descriptionLimit: 30,
    crops: [],
    note: 'Facebook Carousel (1:1 cards, up to 10 slides) with copy above media and headline/CTA footer.',
  },
  {
    id: 'meta_fb_sponsored', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Sponsored Feed Ad', shortLabel: 'FB Sponsored',
    w: 1080, h: 1080, ratio: '1:1', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: true,
    captionLimit: 2200, foldMobile: 125, foldDesktop: 125, headlineLimit: 40, descriptionLimit: 30,
    crops: [],
    note: 'Meta Ads Guide Facebook Feed Ad: primary text recommended <=125 chars, headline <=40 chars, description <=30 chars.',
  },
  {
    id: 'meta_fb_right_column', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Right-Column Ad', shortLabel: 'FB Right Col',
    w: 1200, h: 1200, ratio: '1:1', devices: ['desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true,
    captionLimit: 125, foldMobile: 90, foldDesktop: 90, headlineLimit: 40, descriptionLimit: 30,
    crops: [],
    note: 'Desktop-only Facebook Right-Column Ad card. Compact thumbnail + headline (<=40 chars) + display domain.',
  },
  {
    id: 'meta_fb_reel', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Reel (9:16)', shortLabel: 'FB Reel',
    w: 1080, h: 1920, ratio: '9:16', devices: ['mobile'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false, safeZone: 'reel',
    captionLimit: 2200, foldMobile: 72, foldDesktop: 72, headlineLimit: 40,
    crops: [],
    note: 'Mobile-only 9:16 Facebook Reel with right-rail actions and bottom page/caption safe zone (top 14%, bottom 35%).',
  },
  {
    id: 'meta_fb_story', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Story (9:16)', shortLabel: 'FB Story',
    w: 1080, h: 1920, ratio: '9:16', devices: ['mobile'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false, safeZone: 'story',
    captionLimit: 2200, foldMobile: 90, foldDesktop: 90, headlineLimit: 40,
    crops: [],
    note: 'Mobile-only 9:16 Facebook Story with top progress bars and bottom reply/CTA clearance (top 14%, bottom 20%).',
  },
  {
    id: 'meta_fb_page_cover', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Page Cover (851×315)', shortLabel: 'FB Page Cover',
    w: 851, h: 315, ratio: '2.7:1', devices: ['desktop', 'mobile'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: false, sponsored: false, bannerKind: 'meta_fb_page_cover',
    safeZone: 'meta_fb_page_cover', mobileDims: { w: 640, h: 360 },
    crops: [],
    note: 'Meta Facebook Page Cover: 851×315 desktop (640×360 mobile safe crop). Keep logos and key text inside centered 640×315 safe area.',
  },
  {
    id: 'meta_fb_event_cover', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Event Cover (1920×1005)', shortLabel: 'FB Event Cover',
    w: 1920, h: 1005, ratio: '1.91:1', devices: ['desktop', 'mobile'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: false, sponsored: false, bannerKind: 'meta_fb_event_cover',
    crops: [],
    note: 'Meta Facebook Event Cover (1920×1005, 1.91:1). Displayed at top of event pages and newsfeed invites.',
  },
  {
    id: 'meta_fb_group_cover', group: 'meta_facebook', channel: 'facebook', platform: 'Facebook',
    label: 'Facebook Group Cover (1640×856)', shortLabel: 'FB Group Cover',
    w: 1640, h: 856, ratio: '1.91:1', devices: ['desktop', 'mobile'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: false, sponsored: false, bannerKind: 'meta_fb_group_cover',
    safeZone: 'meta_fb_group_cover',
    crops: [],
    note: 'Meta Facebook Group Cover (1640×856). Keep critical text inside the 1640×662 center vertical safe area.',
  },

  // ---- Google Display & YouTube ----
  {
    id: 'google_rda_landscape', group: 'google_youtube', channel: 'google_display', platform: 'Google Display',
    label: 'Google Responsive Display (1.91:1)', shortLabel: 'GDN RDA 1.91:1',
    w: 1200, h: 628, ratio: '1.91:1', devices: ['mobile', 'desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true,
    headlineLimit: 90, headlineShortRec: 30, descriptionLimit: 90,
    crops: [],
    note: 'Google Ads Responsive Display Ad (landscape 1.91:1). Short headline <=30 chars (long <=90), description <=90 chars.',
  },
  {
    id: 'google_rda_square', group: 'google_youtube', channel: 'google_display', platform: 'Google Display',
    label: 'Google Responsive Display (1:1)', shortLabel: 'GDN RDA 1:1',
    w: 1200, h: 1200, ratio: '1:1', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: true,
    headlineLimit: 90, headlineShortRec: 30, descriptionLimit: 90,
    crops: [],
    note: 'Google Ads Responsive Display Ad (square 1:1). Short headline <=30 chars (long <=90), description <=90 chars.',
  },
  {
    id: 'google_banner_300x250', group: 'google_youtube', channel: 'google_display', platform: 'Google Display',
    label: 'Display Banner (300×250)', shortLabel: 'Banner 300×250',
    w: 300, h: 250, ratio: '6:5', devices: ['mobile', 'desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true, banner: true,
    headlineLimit: 90, descriptionLimit: 90,
    crops: [],
    note: 'Standard IAB / Google Display Medium Rectangle (300×250) rendered in web-slot chrome.',
  },
  {
    id: 'google_banner_728x90', group: 'google_youtube', channel: 'google_display', platform: 'Google Display',
    label: 'Display Leaderboard (728×90)', shortLabel: 'Banner 728×90',
    w: 728, h: 90, ratio: '728:90', devices: ['desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true, banner: true,
    headlineLimit: 90, descriptionLimit: 90,
    crops: [],
    note: 'Desktop-only Google Display Leaderboard banner (728×90) in top web-slot chrome.',
  },
  {
    id: 'google_banner_160x600', group: 'google_youtube', channel: 'google_display', platform: 'Google Display',
    label: 'Display Skyscraper (160×600)', shortLabel: 'Banner 160×600',
    w: 160, h: 600, ratio: '4:15', devices: ['desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true, banner: true,
    headlineLimit: 90, descriptionLimit: 90,
    crops: [],
    note: 'Desktop-only Google Display Wide Skyscraper banner (160×600) in sidebar web-slot chrome.',
  },
  {
    id: 'yt_shorts', group: 'google_youtube', channel: 'youtube', platform: 'YouTube Shorts',
    label: 'YouTube Shorts (9:16)', shortLabel: 'YT Shorts',
    w: 1080, h: 1920, ratio: '9:16', devices: ['mobile'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false, safeZone: 'short',
    captionLimit: 100, foldMobile: 70, foldDesktop: 70, headlineLimit: 100,
    crops: [],
    note: 'Mobile-only 9:16 YouTube Shorts player. Keep clear of right action rail (16%) and bottom 30% channel/title overlay.',
  },
  {
    id: 'yt_instream', group: 'google_youtube', channel: 'youtube', platform: 'YouTube',
    label: 'YouTube In-Stream / Video (16:9)', shortLabel: 'YT In-Stream',
    w: 1920, h: 1080, ratio: '16:9', devices: ['mobile', 'desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true,
    captionLimit: 5000, foldMobile: 100, foldDesktop: 150, headlineLimit: 15, descriptionLimit: 90,
    crops: [],
    note: 'YouTube 16:9 In-Stream video / ad player chrome with progress bar, Ad badge, Skip Ad pill, and companion CTA.',
  },
  {
    id: 'yt_infeed', group: 'google_youtube', channel: 'youtube', platform: 'YouTube',
    label: 'YouTube In-Feed / Discovery', shortLabel: 'YT In-Feed',
    w: 1280, h: 720, ratio: '16:9', devices: ['mobile', 'desktop'], defaultDevice: 'mobile',
    cardinality: 'single', adCapable: true, sponsored: false, maxThumbnailBytes: 2 * 1024 * 1024,
    captionLimit: 5000, headlineLimit: 100, descriptionLimit: 70,
    crops: [],
    note: 'YouTube In-Feed / Discovery thumbnail card (16:9, <=2 MB thumbnail, headline <=100 chars, description <=70 chars).',
  },
  {
    id: 'yt_channel_banner', group: 'google_youtube', channel: 'youtube', platform: 'YouTube',
    label: 'YouTube Channel Banner (2560×1440)', shortLabel: 'YT Channel Banner',
    w: 2560, h: 1440, ratio: '16:9', devices: ['desktop', 'mobile'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: false, sponsored: false, bannerKind: 'youtube_channel',
    safeZone: 'yt_channel_banner',
    crops: [],
    note: 'YouTube Channel Banner (2560×1440 TV canvas). All-device safe area: 1546×423 centered; Desktop strip: 2560×423.',
  },

  // ---- LinkedIn (Organic & Ads) ----
  {
    id: 'li_feed', group: 'linkedin', channel: 'linkedin', platform: 'LinkedIn',
    label: 'LinkedIn Feed Post', shortLabel: 'LI Feed',
    w: 1200, h: 627, ratio: '1.91:1', devices: ['mobile', 'desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: false, sponsored: false,
    captionLimit: 3000, foldMobile: 140, foldDesktop: 210,
    crops: [],
    note: 'LinkedIn organic feed card. Copy sits above media and truncates around 140 chars (mobile) / 210 chars (desktop).',
  },
  {
    id: 'li_carousel', group: 'linkedin', channel: 'linkedin', platform: 'LinkedIn',
    label: 'LinkedIn Carousel / Document', shortLabel: 'LI Carousel',
    w: 1080, h: 1350, ratio: '4:5', devices: ['mobile', 'desktop'], defaultDevice: 'desktop',
    cardinality: 'carousel', maxSlides: 20, adCapable: false, sponsored: false,
    captionLimit: 3000, foldMobile: 140, foldDesktop: 210,
    crops: [],
    note: 'LinkedIn multi-slide image or PDF document carousel slider with page counter and navigation.',
  },
  {
    id: 'li_sponsored', group: 'linkedin', channel: 'linkedin', platform: 'LinkedIn',
    label: 'LinkedIn Sponsored Ad', shortLabel: 'LI Sponsored',
    w: 1200, h: 627, ratio: '1.91:1', devices: ['mobile', 'desktop'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: true, sponsored: true,
    captionLimit: 600, foldMobile: 150, foldDesktop: 150, headlineLimit: 200, headlineShortRec: 70, descriptionLimit: 300,
    crops: [],
    note: 'LinkedIn Marketing Solutions Sponsored Content: intro text <=150 chars recommended (600 max), headline <=70 chars recommended (200 max).',
  },

  // ---- X (Twitter) ----
  {
    id: 'x_header_banner', group: 'x_social', channel: 'x', platform: 'X',
    label: 'X Profile Header (1500×500)', shortLabel: 'X Header Banner',
    w: 1500, h: 500, ratio: '3:1', devices: ['desktop', 'mobile'], defaultDevice: 'desktop',
    cardinality: 'single', adCapable: false, sponsored: false, bannerKind: 'x_header_banner',
    safeZone: 'x_header_banner',
    crops: [],
    note: 'X Profile Header Banner (1500×500, 3:1). Leave bottom-left clear for circular avatar overlap and keep text within 1500×360 mobile safe area.',
  },
];

export const PLACEMENT_BY_ID = Object.fromEntries(PLACEMENTS.map(p => [p.id, p]));

export function placementsForGroup(groupId) {
  return PLACEMENTS.filter(p => p.group === groupId);
}

// Legacy / extended format specs retained for backward compatibility with previewSpecId & existing tests
export const PREVIEW_SPECS = [
  // ---- Instagram (Meta first) ----
  { id: 'ig_post-4x5', placementId: 'meta_ig_feed_portrait', platform: 'ig', label: 'Feed Portrait (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: ['grid3x4'], note: 'Recommended portrait feed post. Crops to 3:4 on Profile Grid.' },
  { id: 'ig_post-3x4', placementId: 'meta_ig_feed_portrait', platform: 'ig', label: 'Feed Vertical (3:4)', w: 1080, h: 1440, ratio: '3:4', kind: 'image', mode: 'feed', crops: [], note: 'Native 3:4 vertical feed & profile grid match.' },
  { id: 'ig_post-1x1', placementId: 'meta_ig_feed_square', platform: 'ig', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: ['grid3x4'], note: 'Square feed post. Center-crops to 3:4 on Profile Grid.' },
  { id: 'ig_post-landscape', placementId: 'meta_ig_feed_square', platform: 'ig', label: 'Feed Landscape (1.91:1)', w: 1080, h: 566, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: ['grid3x4'], note: 'Wide landscape post. Crops heavily on 3:4 Profile Grid.' },
  { id: 'ig_post-video-4x5', placementId: 'meta_ig_feed_portrait', platform: 'ig', label: 'Feed Video (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'video', mode: 'feed', crops: ['grid3x4'], note: '4:5 feed video (MP4/WebM).' },
  { id: 'ig_carousel-4x5', placementId: 'meta_ig_carousel', platform: 'ig', label: 'Carousel Portrait (4:5, up to 20)', w: 1080, h: 1350, ratio: '4:5', kind: 'carousel', mode: 'feed', maxSlides: 20, crops: ['grid3x4'], note: 'Up to 20 mixed image + video slides.' },
  { id: 'ig_carousel-1x1', placementId: 'meta_ig_carousel', platform: 'ig', label: 'Carousel Square (1:1, up to 20)', w: 1080, h: 1080, ratio: '1:1', kind: 'carousel', mode: 'feed', maxSlides: 20, crops: ['grid3x4'], note: 'Square carousel up to 20 slides.' },
  { id: 'ig_reel', placementId: 'meta_ig_reel', platform: 'ig', label: 'Reel (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'reel', crops: ['feed4x5', 'grid3x4'], note: 'Keep text clear of top 14%, bottom 35%, and 6% sides. Crops to 4:5 in Feed and 3:4 on Grid.' },
  { id: 'ig_reel-cover', placementId: 'meta_ig_reel', platform: 'ig', label: 'Reel Cover (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'reel', safeZone: 'reel', crops: ['feed4x5', 'grid3x4'], note: 'Custom Reel cover shown in Feed (4:5) and Profile Grid (3:4).' },
  { id: 'ig_story-image', placementId: 'meta_ig_story', platform: 'ig', label: 'Story Image (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'story', safeZone: 'story', crops: [], note: 'Keep focal text inside 14% top and 20% bottom safe zone.' },
  { id: 'ig_story-video', placementId: 'meta_ig_story', platform: 'ig', label: 'Story Video (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'story', safeZone: 'story', crops: [], note: 'Full-screen 9:16 vertical Story video.' },
  { id: 'ig_profile-photo', placementId: 'meta_ig_feed_square', platform: 'ig', label: 'Profile Photo (1:1 Circle)', w: 320, h: 320, ratio: '1:1', kind: 'image', mode: 'profile', circle: true, crops: [], note: 'Circular crop mask at 320×320.' },

  // ---- Facebook (Meta first) ----
  { id: 'fb_post-4x5', placementId: 'meta_fb_feed', platform: 'fb', label: 'Feed Portrait (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: [], note: 'Portrait Facebook feed image.' },
  { id: 'fb_post-1x1', placementId: 'meta_fb_feed', platform: 'fb', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'Square Facebook feed image.' },
  { id: 'fb_link-landscape', placementId: 'meta_fb_sponsored', platform: 'fb', label: 'Link / Sponsored (1.91:1)', w: 1200, h: 628, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: [], note: 'Standard 1200×628 link preview & sponsored feed ad.' },
  { id: 'fb_video-16x9', placementId: 'meta_fb_feed', platform: 'fb', label: 'Video (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Widescreen 16:9 Facebook feed video.' },
  { id: 'fb_story-image', placementId: 'meta_fb_story', platform: 'fb', label: 'Story (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'story', safeZone: 'story', crops: [], note: 'Facebook Story 9:16 with top 14% / bottom 20% UI clearance.' },
  { id: 'fb_reel', placementId: 'meta_fb_reel', platform: 'fb', label: 'Reel (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'reel', crops: [], note: 'Facebook Reel 9:16 with safe-zone overlays.' },
  { id: 'fb_page-cover', placementId: 'meta_fb_page_cover', platform: 'fb', label: 'Page Cover (851×315)', w: 851, h: 315, ratio: '2.7:1', kind: 'image', mode: 'cover', mobileSafeWidthPct: 75, crops: ['fbMobileCover'], note: 'Desktop shows full 851×315; Mobile crops ~12.5% from each side.' },
  { id: 'fb_event-cover', placementId: 'meta_fb_event_cover', platform: 'fb', label: 'Event Cover (1920×1005)', w: 1920, h: 1005, ratio: '1.91:1', kind: 'image', mode: 'cover', crops: [], note: 'Facebook Event Cover 1920×1005.' },
  { id: 'fb_group-cover', placementId: 'meta_fb_group_cover', platform: 'fb', label: 'Group Cover (1640×856)', w: 1640, h: 856, ratio: '1.91:1', kind: 'image', mode: 'cover', crops: [], note: 'Facebook Group Cover 1640×856 (1640×662 center safe area).' },
  { id: 'fb_profile-photo', placementId: 'meta_fb_feed', platform: 'fb', label: 'Profile Photo (1:1 Circle)', w: 320, h: 320, ratio: '1:1', kind: 'image', mode: 'profile', circle: true, crops: [], note: 'Circular Facebook Page avatar.' },

  // ---- Google Display ----
  { id: 'gdn_rda-landscape', placementId: 'google_rda_landscape', platform: 'gdn', label: 'Responsive Display (1.91:1)', w: 1200, h: 628, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: [], note: 'Google Responsive Display Ad landscape.' },
  { id: 'gdn_rda-square', placementId: 'google_rda_square', platform: 'gdn', label: 'Responsive Display (1:1)', w: 1200, h: 1200, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'Google Responsive Display Ad square.' },
  { id: 'gdn_300x250', placementId: 'google_banner_300x250', platform: 'gdn', label: 'Medium Rectangle (300×250)', w: 300, h: 250, ratio: '6:5', kind: 'image', mode: 'feed', crops: [], note: 'Standard 300×250 web banner.' },
  { id: 'gdn_728x90', placementId: 'google_banner_728x90', platform: 'gdn', label: 'Leaderboard (728×90)', w: 728, h: 90, ratio: '728:90', kind: 'image', mode: 'feed', crops: [], note: 'Desktop leaderboard banner.' },
  { id: 'gdn_160x600', placementId: 'google_banner_160x600', platform: 'gdn', label: 'Wide Skyscraper (160×600)', w: 160, h: 600, ratio: '4:15', kind: 'image', mode: 'feed', crops: [], note: 'Desktop skyscraper banner.' },

  // ---- YouTube ----
  { id: 'yt_video-16x9', placementId: 'yt_instream', platform: 'yt', label: 'Video / In-Stream (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Standard 16:9 YouTube video / In-Stream ad.' },
  { id: 'yt_short', placementId: 'yt_shorts', platform: 'yt', label: 'Short (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'short', crops: [], note: 'Keep clear of right-side action rail (16%) and bottom 30%.' },
  { id: 'yt_thumbnail', placementId: 'yt_infeed', platform: 'yt', label: 'In-Feed / Thumbnail (16:9, <2 MB)', w: 1280, h: 720, ratio: '16:9', kind: 'image', mode: 'feed', maxThumbnailBytes: 2 * 1024 * 1024, crops: [], note: 'YouTube enforces a 2 MB maximum for custom thumbnails.' },
  { id: 'yt_channel-banner', placementId: 'yt_channel_banner', platform: 'yt', label: 'Channel Banner (2560×1440)', w: 2560, h: 1440, ratio: '16:9', kind: 'image', mode: 'cover', crops: [], note: 'YouTube Channel Banner 2560×1440 with 1546×423 all-device safe area and 2560×423 desktop strip.' },

  // ---- LinkedIn ----
  { id: 'li_image-landscape', placementId: 'li_feed', platform: 'li', label: 'Feed Landscape (1.91:1)', w: 1200, h: 627, ratio: '1.91:1', kind: 'image', mode: 'feed', crops: [], note: 'LinkedIn landscape feed post.' },
  { id: 'li_image-1x1', placementId: 'li_feed', platform: 'li', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'LinkedIn square post.' },
  { id: 'li_image-vertical', placementId: 'li_feed', platform: 'li', label: 'Feed Vertical (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: [], note: 'LinkedIn vertical 4:5 image.' },
  { id: 'li_document-carousel', placementId: 'li_carousel', platform: 'li', label: 'PDF Document Carousel (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'pdf', mode: 'document', crops: [], note: 'Multi-page PDF rendered as a swipeable LinkedIn document carousel.' },
  { id: 'li_video-16x9', placementId: 'li_feed', platform: 'li', label: 'Video Landscape (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Widescreen LinkedIn video.' },
  { id: 'li_video-vertical', placementId: 'li_feed', platform: 'li', label: 'Video Vertical (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', crops: [], note: 'Vertical LinkedIn video.' },

  // ---- Extended legacy specs ----
  { id: 'x_image-16x9', platform: 'x', label: 'Feed Image (16:9)', w: 1600, h: 900, ratio: '16:9', kind: 'image', mode: 'feed', crops: [], note: 'Single-image 16:9 X post.' },
  { id: 'x_image-1x1', platform: 'x', label: 'Feed Square (1:1)', w: 1080, h: 1080, ratio: '1:1', kind: 'image', mode: 'feed', crops: [], note: 'Square X post.' },
  { id: 'x_video-16x9', platform: 'x', label: 'Video (16:9)', w: 1920, h: 1080, ratio: '16:9', kind: 'video', mode: 'feed', crops: [], note: 'Widescreen X video.' },
  { id: 'x_header', placementId: 'x_header_banner', platform: 'x', label: 'Profile Header (3:1)', w: 1500, h: 500, ratio: '3:1', kind: 'image', mode: 'cover', mobileSafeWidthPct: 82, crops: [], note: 'Profile banner 1500×500 with bottom-left avatar overlap.' },
  { id: 'pin_standard', platform: 'pin', label: 'Standard Pin (2:3)', w: 1000, h: 1500, ratio: '2:3', kind: 'image', mode: 'feed', crops: [], note: 'Classic 2:3 vertical Pin.' },
  { id: 'pin_video', platform: 'pin', label: 'Video Pin (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', crops: [], note: 'Vertical 9:16 video Pin.' },
  { id: 'snap_story-image', platform: 'snap', label: 'Story Image (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'image', mode: 'story', safeZone: 'story', crops: [], note: 'Snapchat Story with top 14% / bottom 20% UI clearance.' },
  { id: 'snap_video', platform: 'snap', label: 'Spotlight / Story Video (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'story', safeZone: 'story', crops: [], note: 'Full-screen 9:16 Snapchat video.' },
  { id: 'th_post-4x5', platform: 'th', label: 'Post Portrait (4:5)', w: 1080, h: 1350, ratio: '4:5', kind: 'image', mode: 'feed', crops: [], note: 'Threads 4:5 portrait image.' },
  { id: 'th_carousel-4x5', platform: 'th', label: 'Carousel (4:5, up to 10)', w: 1080, h: 1350, ratio: '4:5', kind: 'carousel', mode: 'feed', maxSlides: 10, crops: [], note: 'Threads carousel up to 10 slides.' },
  { id: 'tt_video', platform: 'tt', label: 'Video (9:16)', w: 1080, h: 1920, ratio: '9:16', kind: 'video', mode: 'reel', safeZone: 'short', crops: [], note: 'TikTok 9:16 vertical video with right rail (16%) and bottom caption (30%) clearance.' },
];

export const SPEC_BY_ID = Object.fromEntries(PREVIEW_SPECS.map(s => [s.id, s]));

export function specsForPlatform(platformId) {
  return PREVIEW_SPECS.filter(s => s.platform === platformId);
}

/** Resolve canonical placements for a deliverable, cleanly mapping legacy type/platforms when placements[] is empty. */
export function resolveDeliverablePlacements(item) {
  const explicit = Array.isArray(item?.placements)
    ? item.placements.map(id => PLACEMENT_BY_ID[id]).filter(Boolean)
    : [];
  if (explicit.length > 0) return explicit;

  const out = [];
  const add = (id) => {
    const p = PLACEMENT_BY_ID[id];
    if (p && !out.some(x => x.id === p.id)) out.push(p);
  };

  // Map legacy previewSpecId first if set
  if (item?.previewSpecId) {
    if (PLACEMENT_BY_ID[item.previewSpecId]) add(item.previewSpecId);
    else if (SPEC_BY_ID[item.previewSpecId]?.placementId) add(SPEC_BY_ID[item.previewSpecId].placementId);
  }

  const platforms = Array.isArray(item?.platforms) ? item.platforms : [];
  const type = String(item?.type || 'Post');
  const assets = Array.isArray(item?.assets) ? item.assets : [];
  const slideCount = assets.filter(a => a.kind === 'slide').length;
  const hasBannerAsset = type === 'Banner' || assets.some(a => a.kind === 'banner');
  const hasPdf = assets.some(a => a.mediaKind === 'pdf' || a.kind === 'document' || /\.pdf(\?|$)/i.test(a.url || ''));
  const hasAd = Boolean(item?.adHeadline || item?.adCta || item?.destinationUrl);

  if (hasBannerAsset) {
    if (platforms.includes('YouTube')) add('yt_channel_banner');
    if (platforms.includes('Facebook')) {
      add('meta_fb_page_cover');
      add('meta_fb_event_cover');
      add('meta_fb_group_cover');
    }
    if (platforms.includes('X')) add('x_header_banner');
    if (out.length === 0) {
      add('yt_channel_banner');
      add('meta_fb_page_cover');
      add('x_header_banner');
    }
    return out;
  }

  if (platforms.includes('Instagram')) {
    if (type === 'Reel') add('meta_ig_reel');
    else if (type === 'Story') add('meta_ig_story');
    else if (type === 'Carousel' || slideCount > 1) add('meta_ig_carousel');
    else add('meta_ig_feed_portrait');
  }
  if (platforms.includes('Facebook')) {
    if (type === 'Reel') add('meta_fb_reel');
    else if (type === 'Story') add('meta_fb_story');
    else if (type === 'Carousel' || slideCount > 1) add('meta_fb_carousel');
    else if (hasAd) add('meta_fb_sponsored');
    else add('meta_fb_feed');
  }
  if (platforms.includes('Google Display')) {
    add('google_rda_landscape');
    add('google_rda_square');
  }
  if (platforms.includes('YouTube Shorts')) {
    add('yt_shorts');
  }
  if (platforms.includes('YouTube')) {
    if (type === 'Reel' || type === 'Story') add('yt_shorts');
    else if (hasAd) add('yt_instream');
    else add('yt_infeed');
  }
  if (platforms.includes('LinkedIn')) {
    if (type === 'Carousel' || type === 'Document' || hasPdf || slideCount > 1) add('li_carousel');
    else if (hasAd) add('li_sponsored');
    else add('li_feed');
  }
  if (platforms.includes('X')) {
    add('x_header_banner');
  }

  // Fallback for legacy deliverables with no platforms set
  if (out.length === 0) {
    if (type === 'Reel') add('meta_ig_reel');
    else if (type === 'Story') add('meta_ig_story');
    else if (type === 'Carousel' || slideCount > 1) add('meta_ig_carousel');
    else if (type === 'Document' || hasPdf) add('li_carousel');
    else if (type === 'Video') add('yt_instream');
    else add('meta_ig_feed_portrait');
  }
  return out;
}

/** Resolve active device ('mobile' | 'desktop') for a placement without mutating saved data. */
export function resolveDeviceForPlacement(placement, requestedDevice = 'mobile') {
  const devices = Array.isArray(placement?.devices) && placement.devices.length ? placement.devices : ['mobile'];
  if (devices.length === 1) {
    const only = devices[0];
    return {
      device: only,
      locked: true,
      lockLabel: only === 'mobile' ? 'Mobile only' : 'Desktop only',
    };
  }
  const active = devices.includes(requestedDevice) ? requestedDevice : (placement.defaultDevice || devices[0]);
  return { device: active, locked: false, lockLabel: '' };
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
    const wPct = Math.min(100, (targetRatio / srcRatio) * 100);
    return { xPct: (100 - wPct) / 2, yPct: 0, wPct, hPct: 100, cropped: true };
  }
  const hPct = Math.min(100, (srcRatio / targetRatio) * 100);
  return { xPct: 0, yPct: (100 - hPct) / 2, wPct: 100, hPct, cropped: true };
}

export function computeSafeZoneInsets(spec) {
  if (!spec?.safeZone || !SAFE_ZONES[spec.safeZone]) {
    return { topPct: 0, bottomPct: 0, leftPct: 0, rightPct: 0, label: '' };
  }
  return SAFE_ZONES[spec.safeZone];
}

/** Format caption + hashtags with per-placement limits, preserving Hindi/Unicode/emoji. */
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
    overLimit: limit > 0 && charCount > limit,
    hashtagCount: normalizedHashtags.length,
    maxHashtags,
    overHashtagLimit: maxHashtags > 0 && normalizedHashtags.length > maxHashtags,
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
  if (platforms.includes('Google Display')) {
    return SPEC_BY_ID['gdn_rda-landscape'];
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
  return typeof url === 'string' && /^https:\/\/.+\.(png|jpe?g|webp|gif|avif)(\?.*)?$/i.test(url);
}
export function isDirectVideoUrl(url) {
  return typeof url === 'string' && /^https:\/\/.+\.(mp4|webm|mov)(\?.*)?$/i.test(url);
}
export function isDirectPdfUrl(url) {
  return typeof url === 'string' && /^https:\/\/.+\.pdf(\?.*)?$/i.test(url);
}

/** Detect private-network / office NAS URLs that external browsers cannot reach. */
export function isPrivateNetworkOrNasUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const lower = rawUrl.trim().toLowerCase();
  if (lower.startsWith('smb://') || lower.startsWith('file://') || lower.startsWith('\\\\')) return true;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.lan') ||
      host.endsWith('.internal') ||
      host.endsWith('.corp') ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /(^|\.)(nas|synology|qnap|quickconnect|myqnapcloud|diskstation)\./.test(host)
    ) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/** Detect SharePoint / OneDrive URLs and derive a safe permission-respecting embed URL when supported. */
export function isSharePointOrOneDriveUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host.endsWith('.sharepoint.com') ||
      host === 'sharepoint.com' ||
      host === '1drv.ms' ||
      host === 'onedrive.live.com' ||
      host.endsWith('.onedrive.live.com')
    );
  } catch {
    return false;
  }
}

export function buildSharePointEmbedUrl(rawUrl) {
  if (!isSharePointOrOneDriveUrl(rawUrl)) return null;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return null;
    if (u.hostname.toLowerCase().includes('onedrive.live.com') && u.pathname.includes('/embed')) {
      return u.toString();
    }
    if (u.hostname.toLowerCase().endsWith('.sharepoint.com') && u.searchParams.get('action') === 'embedview') {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Classify how a Studio asset should be previewed in-browser without proxying arbitrary URLs.
 * Prefers an explicitly supplied `previewUrl` (direct media) over non-embeddable original links.
 */
export function classifyAssetSource(asset) {
  if (!asset) {
    return { kind: 'empty', effectiveUrl: null, originalUrl: null, usingAlternatePreview: false, canOpenOriginal: false, stateLabel: 'No asset', helpText: '' };
  }
  const originalUrl = typeof asset.url === 'string' && asset.url.trim() ? asset.url.trim() : null;
  const canOpenOriginal = Boolean(originalUrl && /^https:\/\//i.test(originalUrl));
  const altPreview = typeof asset.previewUrl === 'string' && /^https:\/\//i.test(asset.previewUrl.trim()) ? asset.previewUrl.trim() : null;

  if (asset.source === 'upload') {
    const kind = asset.mediaKind === 'video' ? 'upload_video' : asset.mediaKind === 'pdf' ? 'upload_pdf' : 'upload_image';
    return { kind, effectiveUrl: null, originalUrl: null, usingAlternatePreview: false, canOpenOriginal: false, stateLabel: 'Private Studio upload', helpText: '' };
  }

  // Optional browser-accessible preview URL supplied separately from the original source link
  if (altPreview) {
    if (isDirectImageUrl(altPreview)) {
      return { kind: 'direct_image', effectiveUrl: altPreview, originalUrl, usingAlternatePreview: true, canOpenOriginal, stateLabel: 'Alternate preview link', helpText: '' };
    }
    if (isDirectVideoUrl(altPreview)) {
      return { kind: 'direct_video', effectiveUrl: altPreview, originalUrl, usingAlternatePreview: true, canOpenOriginal, stateLabel: 'Alternate preview link', helpText: '' };
    }
    if (isDirectPdfUrl(altPreview)) {
      return { kind: 'direct_pdf', effectiveUrl: altPreview, originalUrl, usingAlternatePreview: true, canOpenOriginal, stateLabel: 'Alternate preview link', helpText: '' };
    }
  }

  if (originalUrl) {
    if (isPrivateNetworkOrNasUrl(originalUrl)) {
      return {
        kind: 'nas_private',
        effectiveUrl: null,
        originalUrl,
        usingAlternatePreview: false,
        canOpenOriginal,
        stateLabel: 'Office / Private NAS link',
        helpText: 'Office-only NAS or private-network files cannot be embedded in the browser or accessed by external clients. Upload a preview file or add a browser-accessible alternate preview URL.',
      };
    }
    if (isDirectImageUrl(originalUrl)) {
      return { kind: 'direct_image', effectiveUrl: originalUrl, originalUrl, usingAlternatePreview: false, canOpenOriginal, stateLabel: 'Direct image', helpText: '' };
    }
    if (isDirectVideoUrl(originalUrl)) {
      return { kind: 'direct_video', effectiveUrl: originalUrl, originalUrl, usingAlternatePreview: false, canOpenOriginal, stateLabel: 'Direct video', helpText: '' };
    }
    if (isDirectPdfUrl(originalUrl)) {
      return { kind: 'direct_pdf', effectiveUrl: originalUrl, originalUrl, usingAlternatePreview: false, canOpenOriginal, stateLabel: 'Direct PDF', helpText: '' };
    }
    if (isSharePointOrOneDriveUrl(originalUrl)) {
      const embedUrl = buildSharePointEmbedUrl(originalUrl);
      if (embedUrl) {
        return {
          kind: 'sharepoint_embed',
          effectiveUrl: embedUrl,
          originalUrl,
          usingAlternatePreview: false,
          canOpenOriginal,
          stateLabel: 'SharePoint / OneDrive preview',
          helpText: 'Permission-respecting web preview. Requires an active Microsoft sign-in with access to the file.',
        };
      }
      return {
        kind: 'sharepoint_auth',
        effectiveUrl: null,
        originalUrl,
        usingAlternatePreview: false,
        canOpenOriginal,
        stateLabel: 'SharePoint / OneDrive sign-in required',
        helpText: 'This SharePoint/OneDrive link cannot be embedded directly. Open the original file with your Microsoft account, or ask the team to add an alternate browser-accessible preview link or uploaded creative.',
      };
    }
  }

  return {
    kind: 'external_link',
    effectiveUrl: null,
    originalUrl,
    usingAlternatePreview: false,
    canOpenOriginal,
    stateLabel: 'External link (not embeddable)',
    helpText: 'This link points to an external page rather than a direct image or video file. Open the original link or supply an alternate preview URL.',
  };
}

/** Extract clean display domain/path for Sponsored/Ad bars. */
export function formatDisplayDomain(displayUrl, destinationUrl) {
  const clean = String(displayUrl || '').trim();
  if (clean) return clean.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  if (destinationUrl) {
    try {
      const u = new URL(destinationUrl);
      return u.hostname.replace(/^www\./i, '');
    } catch { /* ignore */ }
  }
  return '';
}

/** Check whether measured/stored pixel dimensions fit a single placement spec. */
export function evaluateAssetDimensions(placement, dims, assetKind = 'main') {
  const warnings = [];
  const w = Number(dims?.width || 0);
  const h = Number(dims?.height || 0);
  if (!(w > 0 && h > 0)) return warnings;
  if (assetKind === 'copy' || assetKind === 'document') return warnings;

  if (assetKind === 'profile_photo') {
    const ratio = w / h;
    if (Math.abs(ratio - 1) > 0.1) {
      warnings.push({
        id: 'profile_aspect',
        severity: 'warn',
        message: `Profile photo (${w}×${h}) is not square (1:1); circular cropping may clip edges.`,
      });
    }
    if (w < 320 || h < 320) {
      warnings.push({
        id: 'profile_low_res',
        severity: 'warn',
        message: `Profile photo (${w}×${h}) is smaller than recommended 320×320 and may look blurry.`,
      });
    }
    return warnings;
  }

  if (!placement || !(placement.w > 0 && placement.h > 0)) return warnings;

  if (placement.banner) {
    const exact = w === placement.w && h === placement.h;
    const retina2x = w === placement.w * 2 && h === placement.h * 2;
    if (!exact && !retina2x) {
      warnings.push({
        id: 'banner_exact_size',
        severity: 'warn',
        message: `Wrong size for ${placement.shortLabel || placement.label}: uploaded ${w}×${h}, expected ${placement.w}×${placement.h} (or 2× retina ${placement.w * 2}×${placement.h * 2}).`,
      });
    }
    return warnings;
  }

  const label = placement.shortLabel || placement.label || 'post type';
  const assetRatio = w / h;
  const targetRatio = placement.w / placement.h;
  const targetVertical = targetRatio < 0.9;
  const targetLandscape = targetRatio > 1.15;
  const assetVertical = assetRatio < 0.95;
  const assetLandscape = assetRatio > 1.05;
  const diffPct = Math.abs(assetRatio - targetRatio) / targetRatio;

  if (targetVertical && assetLandscape) {
    warnings.push({
      id: 'orientation_mismatch',
      severity: 'warn',
      message: `Wrong orientation for ${label} (${placement.ratio}): uploaded ${w}×${h} (landscape) instead of vertical ${placement.w}×${placement.h}.`,
    });
  } else if (targetLandscape && assetVertical) {
    warnings.push({
      id: 'orientation_mismatch',
      severity: 'warn',
      message: `Wrong orientation for ${label} (${placement.ratio}): uploaded ${w}×${h} (portrait) instead of landscape ${placement.w}×${placement.h}.`,
    });
  } else if (diffPct > 0.15) {
    warnings.push({
      id: 'aspect_mismatch',
      severity: 'warn',
      message: `Media aspect ratio (${w}×${h}) differs from ${label} target (${placement.ratio}, ${placement.w}×${placement.h}); cropping may occur.`,
    });
  }

  const minW = Math.round(placement.w * 0.5);
  const minH = Math.round(placement.h * 0.5);
  if (w < minW || h < minH) {
    warnings.push({
      id: 'low_resolution',
      severity: 'warn',
      message: `Low resolution for ${label}: ${w}×${h} is smaller than recommended ${placement.w}×${placement.h} and may look blurry.`,
    });
  }

  return warnings;
}

/** Evaluate whether an asset's dimensions fit a deliverable's post type / target placement. */
export function evaluateAssetSizingForDeliverable(item, dims, assetKind = 'main') {
  const placements = resolveDeliverablePlacements(item);
  const target = placements[0] || inferDefaultSpec(item);
  const warnings = evaluateAssetDimensions(target, dims, assetKind);
  return { ok: warnings.length === 0, target, warnings };
}

/** Evaluate spec-backed copy limits and aspect-ratio warnings for the active placement & media. */
export function evaluatePlacementWarnings(placement, item, activeAsset, measuredDims = null) {
  const warnings = [];
  if (!placement) return warnings;

  const captionData = formatCaptionPreview(item?.caption || '', item?.hashtags || [], {
    limit: placement.captionLimit || 2200,
    truncateAt: placement.foldMobile || 125,
    maxHashtags: placement.maxHashtags || 30,
  });
  if (placement.captionLimit && captionData.overLimit) {
    warnings.push({
      id: 'caption_limit',
      severity: 'error',
      message: `Copy is ${captionData.charCount.toLocaleString()} chars (limit ${placement.captionLimit.toLocaleString()} for ${placement.shortLabel}).`,
    });
  }
  if (placement.maxHashtags && captionData.overHashtagLimit) {
    warnings.push({
      id: 'hashtag_limit',
      severity: 'error',
      message: `${captionData.hashtagCount} hashtags exceeds ${placement.shortLabel} limit (${placement.maxHashtags}).`,
    });
  }

  const headline = String(item?.adHeadline || '').trim();
  if (headline && placement.headlineLimit && Array.from(headline).length > placement.headlineLimit) {
    warnings.push({
      id: 'headline_limit',
      severity: 'error',
      message: `Headline is ${Array.from(headline).length} chars (max ${placement.headlineLimit} for ${placement.shortLabel}).`,
    });
  } else if (headline && placement.headlineShortRec && Array.from(headline).length > placement.headlineShortRec) {
    warnings.push({
      id: 'headline_rec',
      severity: 'warn',
      message: `Headline is ${Array.from(headline).length} chars (${placement.headlineShortRec} chars recommended before truncation).`,
    });
  }

  const desc = String(item?.description || '').trim();
  if (desc && placement.descriptionLimit && Array.from(desc).length > placement.descriptionLimit) {
    warnings.push({
      id: 'description_limit',
      severity: 'warn',
      message: `Description is ${Array.from(desc).length} chars (${placement.descriptionLimit} chars max for ${placement.shortLabel}).`,
    });
  }

  if (placement.maxThumbnailBytes && activeAsset?.sizeBytes > placement.maxThumbnailBytes) {
    warnings.push({
      id: 'thumbnail_size',
      severity: 'error',
      message: `Thumbnail file exceeds the ${Math.round(placement.maxThumbnailBytes / (1024 * 1024))} MB platform limit.`,
    });
  }

  const w = measuredDims?.width || activeAsset?.width;
  const h = measuredDims?.height || activeAsset?.height;
  if (w > 0 && h > 0) {
    warnings.push(...evaluateAssetDimensions(placement, { width: w, height: h }, activeAsset?.kind || 'main'));
  }

  return warnings;
}
