// Meta-first & multi-platform creative previewer for Creative Studio (team + client portal).
// Renders uploaded PNG/JPG/MP4/WebM/PDF and direct HTTPS media against platform crop & safe-zone rules.
// Duplicated in pmt-mobile; keep in sync.
import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Download, ExternalLink, Eye, FileText, Film,
  Grid3X3, Image as ImageIcon, Layers, Lock, Monitor, ShieldAlert, Smartphone, Sparkles,
} from 'lucide-react';
import {
  PREVIEW_PLATFORMS, SPEC_BY_ID, computeCropRect, computeSafeZoneInsets,
  formatCaptionPreview, inferDefaultSpec, isDirectImageUrl, isDirectVideoUrl,
  organizeDeliverableMedia, specsForPlatform,
} from './previewSpecs.js';
import { formatBytes, isHttps } from './core.js';

function useAssetMediaUrl(api, clientId, deliverableId, asset) {
  const [state, setState] = useState({ url: null, loading: false, error: '' });

  useEffect(() => {
    if (!asset) {
      setState({ url: null, loading: false, error: '' });
      return;
    }
    if (asset.source !== 'upload') {
      setState({ url: asset.url || null, loading: false, error: '' });
      return;
    }
    if (!api?.fetchDeliverableAssetBlob) {
      setState({ url: null, loading: false, error: 'Media preview unavailable.' });
      return;
    }
    let alive = true;
    let objectUrl = null;
    setState({ url: null, loading: true, error: '' });
    api.fetchDeliverableAssetBlob(clientId, deliverableId, asset.id)
      .then(({ blob }) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ url: objectUrl, loading: false, error: '' });
      })
      .catch((err) => {
        if (!alive) return;
        setState({ url: null, loading: false, error: err?.message || 'Could not load creative preview.' });
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, clientId, deliverableId, asset?.id, asset?.revision, asset?.source, asset?.url]);

  return state;
}

function MediaSurface({ asset, mediaState, spec, alt, className = 'w-full h-full object-cover', controls = true }) {
  if (!asset) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900/90 text-slate-300 p-4 text-center">
        <ImageIcon size={24} className="text-slate-500 mb-2" />
        <p className="text-xs font-semibold">No creative uploaded for this phase yet</p>
        <p className="text-[11px] text-slate-400 mt-0.5">{spec.w} × {spec.h} ({spec.ratio})</p>
      </div>
    );
  }
  if (mediaState.loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-500 text-xs font-semibold">
        Loading creative…
      </div>
    );
  }
  if (mediaState.error) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-300 p-4 text-center">
        <ShieldAlert size={20} className="text-amber-400 mb-1.5" />
        <p className="text-xs font-semibold">{mediaState.error}</p>
      </div>
    );
  }

  const isPdf = asset.mediaKind === 'pdf' || asset.kind === 'document' || /\.pdf(\?|$)/i.test(asset.fileName || asset.url || '');
  const isVideo = asset.mediaKind === 'video' || (asset.source !== 'upload' && isDirectVideoUrl(asset.url));
  const isImage = asset.mediaKind === 'image' || (asset.source !== 'upload' && isDirectImageUrl(asset.url));

  if (isPdf && mediaState.url) {
    return (
      <div className="w-full h-full flex flex-col bg-slate-100">
        <iframe
          title={asset.label || 'PDF Document Carousel'}
          src={mediaState.url}
          className="w-full flex-1 border-0 bg-white"
        />
        <div className="px-3 py-1.5 bg-slate-900 text-white text-[11px] flex items-center justify-between gap-2">
          <span className="truncate flex items-center gap-1.5"><FileText size={12} /> {asset.fileName || asset.label}</span>
          <a href={mediaState.url} download={asset.fileName || 'document.pdf'} className="inline-flex items-center gap-1 font-bold text-indigo-300 hover:text-white shrink-0">
            <Download size={11} /> PDF
          </a>
        </div>
      </div>
    );
  }

  if (isVideo && mediaState.url) {
    return (
      <video
        src={mediaState.url}
        controls={controls}
        playsInline
        muted
        loop
        className={className}
        aria-label={alt || asset.altText || asset.label}
      />
    );
  }

  if (isImage && mediaState.url) {
    return (
      <img
        src={mediaState.url}
        alt={alt || asset.altText || asset.label}
        className={className}
      />
    );
  }

  return (
    <div className="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-700 p-4 text-center gap-2">
      <ExternalLink size={20} className="text-indigo-600" />
      <p className="text-xs font-bold break-words max-w-[240px]">{asset.label}</p>
      <p className="text-[11px] text-slate-500">External HTTPS link (not directly embeddable)</p>
      {isHttps(asset.url) && (
        <a href={asset.url} target="_blank" rel="noopener noreferrer" className="px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-[11px] font-bold inline-flex items-center gap-1">
          Open link <ExternalLink size={11} />
        </a>
      )}
    </div>
  );
}

function SafeZoneOverlay({ spec }) {
  const z = computeSafeZoneInsets(spec);
  if (!z.topPct && !z.bottomPct && !z.leftPct && !z.rightPct) return null;
  return (
    <div data-testid="overlay-safe-zone" className="pointer-events-none absolute inset-0 z-20">
      {z.topPct > 0 && (
        <div
          style={{ height: `${z.topPct}%` }}
          className="absolute top-0 left-0 right-0 bg-amber-400/20 border-b border-dashed border-amber-300 flex items-end justify-center pb-0.5"
        >
          <span className="text-[9px] font-black uppercase tracking-wider text-amber-100 bg-black/50 px-1.5 rounded">UI top {z.topPct}%</span>
        </div>
      )}
      {z.bottomPct > 0 && (
        <div
          style={{ height: `${z.bottomPct}%` }}
          className="absolute bottom-0 left-0 right-0 bg-amber-400/20 border-t border-dashed border-amber-300 flex items-start justify-center pt-0.5"
        >
          <span className="text-[9px] font-black uppercase tracking-wider text-amber-100 bg-black/50 px-1.5 rounded">UI bottom {z.bottomPct}%</span>
        </div>
      )}
      {z.leftPct > 0 && (
        <div
          style={{ width: `${z.leftPct}%`, top: `${z.topPct}%`, bottom: `${z.bottomPct}%` }}
          className="absolute left-0 bg-amber-400/15 border-r border-dashed border-amber-300/80"
        />
      )}
      {z.rightPct > 0 && (
        <div
          style={{ width: `${z.rightPct}%`, top: `${z.topPct}%`, bottom: `${z.bottomPct}%` }}
          className="absolute right-0 bg-amber-400/15 border-l border-dashed border-amber-300/80 flex items-center justify-center"
        >
          <span className="text-[8px] font-black uppercase text-amber-100 bg-black/50 px-1 rounded -rotate-90 whitespace-nowrap">Rail {z.rightPct}%</span>
        </div>
      )}
    </div>
  );
}

function CropGuidesOverlay({ spec }) {
  if (!spec?.crops?.length) return null;
  const feed4x5 = spec.crops.includes('feed4x5') ? computeCropRect(spec.w, spec.h, 4 / 5) : null;
  const grid3x4 = spec.crops.includes('grid3x4') ? computeCropRect(spec.w, spec.h, 3 / 4) : null;
  return (
    <div data-testid="overlay-crop-guides" className="pointer-events-none absolute inset-0 z-10">
      {feed4x5?.cropped && (
        <div
          style={{ left: `${feed4x5.xPct}%`, top: `${feed4x5.yPct}%`, width: `${feed4x5.wPct}%`, height: `${feed4x5.hPct}%` }}
          className="absolute border-2 border-dashed border-cyan-300/90"
        >
          <span className="absolute top-1 left-1 text-[9px] font-black uppercase text-cyan-100 bg-slate-950/70 px-1.5 py-0.5 rounded">Feed 4:5</span>
        </div>
      )}
      {grid3x4?.cropped && (
        <div
          style={{ left: `${grid3x4.xPct}%`, top: `${grid3x4.yPct}%`, width: `${grid3x4.wPct}%`, height: `${grid3x4.hPct}%` }}
          className="absolute border-2 border-dashed border-indigo-300/90"
        >
          <span className="absolute bottom-1 right-1 text-[9px] font-black uppercase text-indigo-100 bg-slate-950/70 px-1.5 py-0.5 rounded">Grid 3:4</span>
        </div>
      )}
    </div>
  );
}

export default function StudioCreativePreview({
  item,
  api,
  clientName = 'Brand',
  isClientView = false,
  phaseFilter = 'all',
}) {
  const initialSpec = useMemo(() => inferDefaultSpec(item), [item?.id, item?.previewSpecId]);
  const [platformId, setPlatformId] = useState(initialSpec.platform);
  const [specId, setSpecId] = useState(initialSpec.id);
  const [placement, setPlacement] = useState('primary'); // 'primary' | 'grid' | 'cover_mobile'
  const [showSafeZone, setShowSafeZone] = useState(true);
  const [showCropGuides, setShowCropGuides] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [selectedPhase, setSelectedPhase] = useState(phaseFilter);

  useEffect(() => {
    const next = inferDefaultSpec(item);
    setPlatformId(next.platform);
    setSpecId(next.id);
    setSlideIdx(0);
    setPlacement('primary');
  }, [item?.id, item?.previewSpecId]);

  const spec = SPEC_BY_ID[specId] || initialSpec;
  const platformSpecs = useMemo(() => specsForPlatform(platformId), [platformId]);

  // Filter assets by phase when staff switches between final/reference
  const visibleAssets = useMemo(() => {
    const all = Array.isArray(item?.assets) ? item.assets : [];
    if (isClientView || selectedPhase === 'all') return all;
    const byPhase = all.filter(a => a.phase === selectedPhase);
    return byPhase.length ? byPhase : all;
  }, [item?.assets, isClientView, selectedPhase]);

  const { slides, reelCover, profilePhoto } = useMemo(() => organizeDeliverableMedia(visibleAssets), [visibleAssets]);
  const clampedIdx = slides.length ? Math.min(slideIdx, slides.length - 1) : 0;
  const activeAsset = (spec.id === 'ig_reel-cover' && reelCover)
    ? reelCover
    : (spec.mode === 'profile' && profilePhoto)
      ? profilePhoto
      : (slides[clampedIdx] || reelCover || profilePhoto || null);

  const primaryMedia = useAssetMediaUrl(api, item.clientId, item.id, activeAsset);
  const coverMedia = useAssetMediaUrl(api, item.clientId, item.id, reelCover);
  const avatarMedia = useAssetMediaUrl(api, item.clientId, item.id, profilePhoto);

  const handle = item.profileHandle || `@${String(clientName || 'brand').toLowerCase().replace(/[^a-z0-9]+/g, '.')}`;
  const displayName = item.profileName || clientName || 'Brand';
  const captionData = useMemo(
    () => formatCaptionPreview(item.caption || '', item.hashtags || [], { limit: 2200, truncateAt: 125, maxHashtags: 30 }),
    [item.caption, item.hashtags]
  );

  const switchPlatform = (nextPid) => {
    setPlatformId(nextPid);
    const list = specsForPlatform(nextPid);
    if (list.length) setSpecId(list[0].id);
    setPlacement('primary');
  };

  const ytThumbWarning = spec.id === 'yt_thumbnail' && activeAsset?.sizeBytes > 2 * 1024 * 1024;
  const aspectStyle = { aspectRatio: `${spec.w} / ${spec.h}` };
  const isVertical = spec.h > spec.w && (spec.mode === 'story' || spec.mode === 'reel');

  return (
    <section data-testid="panel-creative-preview" className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 @3xl:p-4 space-y-3">
      {/* Header + Meta-first platform switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles size={14} className="text-indigo-600" />
          <p className="text-xs font-black uppercase tracking-[0.14em] text-slate-700">Platform preview</p>
        </div>
        {!isClientView && (
          <div className="flex items-center gap-1 text-[11px]">
            {[['all', 'All'], ['final', 'Final'], ['reference', 'Reference']].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => { setSelectedPhase(id); setSlideIdx(0); }}
                className={`px-2 py-0.5 rounded-full font-bold ${selectedPhase === id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-slate-200'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Platform pills (Meta first) */}
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Preview platform">
        {PREVIEW_PLATFORMS.map(p => (
          <button
            key={p.id}
            type="button"
            role="tab"
            aria-selected={platformId === p.id}
            data-testid={`button-preview-platform-${p.id}`}
            onClick={() => switchPlatform(p.id)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors ${
              platformId === p.id
                ? 'bg-indigo-600 text-white border-indigo-600'
                : p.phase === 'meta'
                  ? 'bg-white text-slate-900 border-indigo-200 hover:bg-indigo-50'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            {p.label}
            {p.phase === 'meta' && platformId !== p.id && <span className="ml-1 text-[9px] uppercase text-indigo-600">Meta</span>}
          </button>
        ))}
      </div>

      {/* Format spec + placement + guide toggles */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          data-testid="select-preview-spec"
          value={spec.id}
          onChange={e => { setSpecId(e.target.value); setPlacement('primary'); }}
          className="flex-1 min-w-[180px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
        >
          {platformSpecs.map(s => (
            <option key={s.id} value={s.id}>{s.label} — {s.w}×{s.h}</option>
          ))}
        </select>

        {platformId === 'ig' && spec.mode !== 'profile' && (
          <div className="flex rounded-xl bg-white border border-slate-200 p-0.5 text-[11px] font-bold">
            <button type="button" data-testid="button-preview-mode-primary" onClick={() => setPlacement('primary')}
              className={`px-2 py-1 rounded-lg ${placement === 'primary' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}>
              {isVertical ? (spec.mode === 'story' ? 'Story 9:16' : 'Reel 9:16') : 'Feed'}
            </button>
            <button type="button" data-testid="button-preview-mode-grid" onClick={() => setPlacement('grid')}
              className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 ${placement === 'grid' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}>
              <Grid3X3 size={11} /> Profile Grid 3:4
            </button>
          </div>
        )}

        {spec.id === 'fb_page-cover' && (
          <div className="flex rounded-xl bg-white border border-slate-200 p-0.5 text-[11px] font-bold">
            <button type="button" data-testid="button-cover-desktop" onClick={() => setPlacement('primary')}
              className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 ${placement === 'primary' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}>
              <Monitor size={11} /> Desktop
            </button>
            <button type="button" data-testid="button-cover-mobile" onClick={() => setPlacement('cover_mobile')}
              className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 ${placement === 'cover_mobile' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500'}`}>
              <Smartphone size={11} /> Mobile crop
            </button>
          </div>
        )}

        {spec.safeZone && (
          <button
            type="button"
            data-testid="toggle-safe-zone"
            aria-pressed={showSafeZone}
            onClick={() => setShowSafeZone(v => !v)}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border ${showSafeZone ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-white text-slate-600 border-slate-200'}`}
          >
            Safe zone {showSafeZone ? 'ON' : 'OFF'}
          </button>
        )}

        {spec.crops?.length > 0 && placement === 'primary' && (
          <button
            type="button"
            data-testid="toggle-crop-guides"
            aria-pressed={showCropGuides}
            onClick={() => setShowCropGuides(v => !v)}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border ${showCropGuides ? 'bg-cyan-50 text-cyan-800 border-cyan-300' : 'bg-white text-slate-600 border-slate-200'}`}
          >
            Crop guides {showCropGuides ? 'ON' : 'OFF'}
          </button>
        )}
      </div>

      {/* Preview Device Frame */}
      <div className="flex justify-center py-1">
        {/* Instagram Profile Grid 3:4 Mode */}
        {platformId === 'ig' && placement === 'grid' ? (
          <div data-testid="preview-ig-grid" className="w-full max-w-[340px] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
            <div className="p-3 flex items-center gap-3 border-b border-slate-100">
              <div className="w-12 h-12 rounded-full overflow-hidden bg-gradient-to-tr from-amber-400 via-pink-500 to-indigo-600 p-0.5 shrink-0">
                <div className="w-full h-full rounded-full overflow-hidden bg-white">
                  {avatarMedia.url ? (
                    <img src={avatarMedia.url} alt={displayName} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full bg-slate-900 text-white text-sm font-black flex items-center justify-center">{displayName.slice(0, 2).toUpperCase()}</div>
                  )}
                </div>
              </div>
              <div className="min-w-0">
                <p className="text-xs font-bold text-slate-900 truncate">{handle}</p>
                <p className="text-[11px] text-slate-500 truncate">{displayName}</p>
                <p className="text-[10px] text-slate-400">3:4 Profile Grid crop preview</p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-0.5 bg-slate-100 p-0.5">
              <div className="relative aspect-[3/4] bg-slate-900 overflow-hidden ring-2 ring-indigo-500">
                <MediaSurface
                  asset={reelCover || activeAsset}
                  mediaState={reelCover ? coverMedia : primaryMedia}
                  spec={spec}
                  controls={false}
                />
                {slides.length > 1 && <span className="absolute top-1 right-1 bg-black/60 text-white rounded px-1 py-0.5 text-[9px] font-bold"><Layers size={9} /></span>}
                {spec.mode === 'reel' && <span className="absolute top-1 right-1 bg-black/60 text-white rounded px-1 py-0.5 text-[9px] font-bold"><Film size={9} /></span>}
              </div>
              {[1, 2, 3, 4, 5].map(n => (
                <div key={n} className="aspect-[3/4] bg-slate-200/70 flex items-center justify-center text-[10px] text-slate-400">Tile {n + 1}</div>
              ))}
            </div>
          </div>
        ) : spec.mode === 'profile' ? (
          /* Circular Profile Photo Preview */
          <div data-testid="preview-profile-photo" className="w-full max-w-[300px] rounded-2xl border border-slate-200 bg-white p-5 flex flex-col items-center gap-3 shadow-sm">
            <div className="w-32 h-32 rounded-full overflow-hidden ring-4 ring-indigo-100 bg-slate-100">
              <MediaSurface asset={activeAsset} mediaState={primaryMedia} spec={spec} controls={false} />
            </div>
            <div className="text-center">
              <p className="text-sm font-bold text-slate-900">{displayName}</p>
              <p className="text-xs text-slate-500">{handle}</p>
              <p className="text-[10px] text-slate-400 mt-1">320×320 circular crop preview</p>
            </div>
          </div>
        ) : spec.id === 'fb_page-cover' ? (
          /* Facebook Page Cover: Desktop vs Mobile side-crop */
          <div data-testid="preview-fb-cover" className="w-full max-w-[460px] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
            <div className="relative w-full overflow-hidden bg-slate-900" style={{ aspectRatio: placement === 'cover_mobile' ? '16 / 9' : '851 / 315' }}>
              <MediaSurface asset={activeAsset} mediaState={primaryMedia} spec={spec} />
              {placement === 'primary' && (
                <div className="pointer-events-none absolute inset-0 flex">
                  <div className="w-[12.5%] bg-red-500/25 border-r border-dashed border-red-300 flex items-center justify-center">
                    <span className="text-[8px] font-black text-white bg-black/60 px-1 rounded -rotate-90 whitespace-nowrap">Mobile crop</span>
                  </div>
                  <div className="flex-1" />
                  <div className="w-[12.5%] bg-red-500/25 border-l border-dashed border-red-300 flex items-center justify-center">
                    <span className="text-[8px] font-black text-white bg-black/60 px-1 rounded -rotate-90 whitespace-nowrap">Mobile crop</span>
                  </div>
                </div>
              )}
            </div>
            <div className="px-4 py-2.5 flex items-center gap-3">
              <div className="w-10 h-10 -mt-6 rounded-full ring-2 ring-white overflow-hidden bg-slate-900 text-white text-xs font-black flex items-center justify-center relative z-10">
                {avatarMedia.url ? <img src={avatarMedia.url} alt={displayName} className="w-full h-full object-cover" /> : displayName.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <p className="text-xs font-bold text-slate-900">{displayName}</p>
                <p className="text-[10px] text-slate-500">{placement === 'cover_mobile' ? 'Mobile centered side-crop view' : 'Desktop 851×315 view (shaded edges crop on mobile)'}</p>
              </div>
            </div>
          </div>
        ) : (
          /* Standard Feed / Vertical Story & Reel / LinkedIn PDF / Multi-Platform Frame */
          <div className={`w-full ${isVertical ? 'max-w-[270px]' : 'max-w-[380px]'} rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm`}>
            {/* Top header bar for Feed posts */}
            {!isVertical && (
              <div className="px-3 py-2 flex items-center gap-2 border-b border-slate-100">
                <div className="w-7 h-7 rounded-full overflow-hidden bg-slate-900 text-white text-[10px] font-black flex items-center justify-center shrink-0">
                  {avatarMedia.url ? <img src={avatarMedia.url} alt={displayName} className="w-full h-full object-cover" /> : displayName.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 truncate">{platformId === 'ig' || platformId === 'th' || platformId === 'x' ? handle : displayName}</p>
                  <p className="text-[10px] text-slate-400 truncate">{spec.label}</p>
                </div>
                {slides.length > 1 && (
                  <span data-testid="badge-carousel-counter" className="text-[10px] font-bold bg-slate-900 text-white px-2 py-0.5 rounded-full">
                    {clampedIdx + 1} / {slides.length}
                  </span>
                )}
              </div>
            )}

            {/* Media Viewport */}
            <div className="relative w-full bg-slate-950 overflow-hidden" style={aspectStyle}>
              <MediaSurface asset={activeAsset} mediaState={primaryMedia} spec={spec} />

              {/* Story progress bar mockup */}
              {isVertical && spec.mode === 'story' && (
                <div className="pointer-events-none absolute top-2 left-2 right-2 z-30 flex gap-1">
                  {(slides.length > 1 ? slides : [0]).map((_, i) => (
                    <span key={i} className={`h-0.5 flex-1 rounded-full ${i <= clampedIdx ? 'bg-white' : 'bg-white/40'}`} />
                  ))}
                </div>
              )}

              {/* Vertical handle overlay */}
              {isVertical && (
                <div className="pointer-events-none absolute bottom-3 left-3 right-12 z-30 text-white drop-shadow">
                  <p className="text-[11px] font-bold truncate">{handle}</p>
                  {captionData.fullText && (
                    <p className="text-[10px] text-white/90 line-clamp-2 mt-0.5">{captionData.fullText}</p>
                  )}
                </div>
              )}

              {showSafeZone && <SafeZoneOverlay spec={spec} />}
              {showCropGuides && <CropGuidesOverlay spec={spec} />}

              {/* Carousel Navigation Arrows */}
              {slides.length > 1 && (
                <>
                  <button
                    type="button"
                    data-testid="button-carousel-prev"
                    disabled={clampedIdx === 0}
                    onClick={() => setSlideIdx(i => Math.max(0, i - 1))}
                    aria-label="Previous slide"
                    className="absolute left-2 top-1/2 -translate-y-1/2 z-30 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center disabled:opacity-30 hover:bg-black/80"
                  >
                    <ChevronLeft size={15} />
                  </button>
                  <button
                    type="button"
                    data-testid="button-carousel-next"
                    disabled={clampedIdx >= slides.length - 1}
                    onClick={() => setSlideIdx(i => Math.min(slides.length - 1, i + 1))}
                    aria-label="Next slide"
                    className="absolute right-2 top-1/2 -translate-y-1/2 z-30 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center disabled:opacity-30 hover:bg-black/80"
                  >
                    <ChevronRight size={15} />
                  </button>
                </>
              )}
            </div>

            {/* Carousel Dots */}
            {slides.length > 1 && (
              <div className="px-3 py-2 flex items-center justify-center gap-1 border-b border-slate-100">
                {slides.map((s, i) => (
                  <button
                    key={s.id || i}
                    type="button"
                    onClick={() => setSlideIdx(i)}
                    aria-label={`Slide ${i + 1}`}
                    className={`w-1.5 h-1.5 rounded-full transition-all ${i === clampedIdx ? 'bg-indigo-600 w-3' : 'bg-slate-300'}`}
                  />
                ))}
              </div>
            )}

            {/* Caption + Hashtags block for Feed posts */}
            {!isVertical && (
              <div className="p-3 space-y-2 text-xs text-slate-800">
                {captionData.fullText ? (
                  <div data-testid="preview-caption-text" className="whitespace-pre-wrap break-words leading-relaxed">
                    <span className="font-bold mr-1.5">{handle}</span>
                    {captionExpanded || !captionData.isTruncated ? captionData.fullText : captionData.truncatedText}
                    {captionData.isTruncated && (
                      <button
                        type="button"
                        data-testid="button-caption-toggle"
                        onClick={() => setCaptionExpanded(v => !v)}
                        className="ml-1 font-bold text-slate-400 hover:text-slate-700"
                      >
                        {captionExpanded ? 'less' : 'more'}
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-slate-400 italic">No caption added yet.</p>
                )}

                {item.description && (
                  <div className="pt-1.5 border-t border-slate-100">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">Description</p>
                    <p className="text-xs text-slate-600 whitespace-pre-wrap break-words mt-0.5">{item.description}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Active slide metadata: Alt text (client-visible) + Internal slide note (staff-only!) */}
      {activeAsset && (
        <div className="space-y-1.5 text-xs">
          {activeAsset.altText && (
            <div data-testid="preview-slide-alt" className="rounded-xl bg-white border border-slate-200 px-3 py-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Alt text: </span>
              <span className="text-slate-700">{activeAsset.altText}</span>
            </div>
          )}
          {!isClientView && activeAsset.slideNote && (
            <div data-testid="preview-slide-internal-note" className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex items-start gap-2">
              <Lock size={12} className="text-amber-700 mt-0.5 shrink-0" />
              <div>
                <p className="text-[10px] font-black uppercase tracking-wider text-amber-800">Internal slide note (hidden from clients)</p>
                <p className="text-xs text-amber-900 whitespace-pre-wrap">{activeAsset.slideNote}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Spec diagnostics bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-700">{spec.w}×{spec.h} ({spec.ratio})</span>
          <span className={captionData.overLimit ? 'text-red-600 font-bold' : ''}>
            Caption: {captionData.charCount.toLocaleString()} / {captionData.limit.toLocaleString()}
          </span>
          <span className={captionData.overHashtagLimit ? 'text-red-600 font-bold' : ''}>
            Hashtags: {captionData.hashtagCount} / {captionData.maxHashtags}
          </span>
          {activeAsset?.sizeBytes && <span>File: {formatBytes(activeAsset.sizeBytes)}</span>}
        </div>
        {ytThumbWarning && (
          <span className="text-red-600 font-bold">Warning: YouTube thumbnails must be under 2 MB.</span>
        )}
      </div>
      <p className="text-[10px] text-slate-400 flex items-center gap-1">
        <Eye size={10} /> {spec.note} Preview approximation only — Flow Pro does not publish directly.
      </p>
    </section>
  );
}
