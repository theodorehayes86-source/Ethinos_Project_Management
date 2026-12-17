// Shared Creative Studio Asset Viewer & In-Platform Previewer (Team Studio + Client Portal + Staff Client Preview).
// Renders platform-faithful mockups for Meta (Instagram & Facebook), Google Display & YouTube, and LinkedIn,
// backed by official platform creative specs, with Mobile/Desktop device switching, safe zones, and source fallbacks.
// Duplicated in pmt-mobile; keep in sync.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Bookmark, Camera, ChevronLeft, ChevronRight, Clapperboard, Eye, Film, Globe, Grid3X3, Heart, Home,
  Images, Info, Layers, Lock, MessageCircle, Monitor, MoreHorizontal, Music2, Play, PlusSquare, Repeat2, Search,
  Send, Share2, ShieldAlert, Smartphone, Sparkles, ThumbsDown, ThumbsUp, User, Volume2, X,
  MapPin, Clock, Columns2, Maximize2,
} from 'lucide-react';
import {
  CTA_LABELS, PLACEMENT_BY_ID, PLACEMENT_GROUPS, computeCropRect, computeSafeZoneInsets,
  evaluatePlacementWarnings, formatCaptionPreview, formatDisplayDomain, organizeDeliverableMedia,
  placementsForGroup, resolveDeliverablePlacements, resolveDeviceForPlacement,
} from './previewSpecs.js';
import StudioAssetViewer, { MediaSurface, useAssetMediaUrl } from './StudioAssetViewer.jsx';
import { formatBytes } from './core.js';

function SafeZoneOverlay({ spec }) {
  const z = computeSafeZoneInsets(spec);
  if (!z.topPct && !z.bottomPct && !z.leftPct && !z.rightPct && !z.avatarZone) return null;

  // Special multi-tier safe-zone overlay for YouTube Channel Banner (2560x1440)
  if (spec?.id === 'yt_channel_banner') {
    return (
      <div data-testid="overlay-safe-zone" className="pointer-events-none absolute inset-0 z-30">
        {/* Top & bottom TV-only regions */}
        <div style={{ height: '35.3%' }} className="absolute top-0 inset-x-0 bg-slate-950/45 border-b border-dashed border-cyan-300 flex items-end justify-between px-2 pb-0.5">
          <span className="text-[8px] font-black uppercase text-cyan-100 bg-black/65 px-1.5 rounded">TV only (2560×1440)</span>
          <span className="text-[8px] font-black uppercase text-cyan-100 bg-black/65 px-1.5 rounded">Desktop strip: 2560×423</span>
        </div>
        <div style={{ height: '35.3%' }} className="absolute bottom-0 inset-x-0 bg-slate-950/45 border-t border-dashed border-cyan-300" />
        {/* Left & right desktop-only wings inside 2560x423 strip */}
        <div style={{ top: '35.3%', bottom: '35.3%', left: 0, width: '19.8%' }} className="absolute bg-amber-400/20 border-r-2 border-dashed border-amber-300" />
        <div style={{ top: '35.3%', bottom: '35.3%', right: 0, width: '19.8%' }} className="absolute bg-amber-400/20 border-l-2 border-dashed border-amber-300" />
        {/* Center all-device safe area 1546x423 */}
        <div
          style={{ top: '35.3%', bottom: '35.3%', left: '19.8%', right: '19.8%' }}
          className="absolute border-2 border-emerald-400 flex items-start justify-center pt-0.5"
        >
          <span className="text-[8px] font-black uppercase tracking-wider text-emerald-100 bg-black/75 px-1.5 py-0.5 rounded">
            All-device safe area (1546×423)
          </span>
        </div>
      </div>
    );
  }

  // Special overlay for X Profile Header (1500x500) with bottom-left avatar + mobile crop guides
  if (spec?.id === 'x_header_banner') {
    return (
      <div data-testid="overlay-safe-zone" className="pointer-events-none absolute inset-0 z-30">
        <div style={{ height: '14%' }} className="absolute top-0 inset-x-0 bg-amber-400/20 border-b border-dashed border-amber-300 flex items-end justify-center pb-0.5">
          <span className="text-[8px] font-black uppercase text-amber-100 bg-black/65 px-1.5 rounded">Mobile crop margin (1500×360 safe)</span>
        </div>
        <div style={{ height: '14%' }} className="absolute bottom-0 inset-x-0 bg-amber-400/20 border-t border-dashed border-amber-300" />
        {/* Bottom-left avatar overlap zone */}
        <div
          style={{ left: '3%', bottom: 0, width: '18%', height: '48%' }}
          className="absolute rounded-t-full bg-red-500/35 border-2 border-dashed border-red-300 flex items-center justify-center"
        >
          <span className="text-[8px] font-black uppercase text-white bg-black/75 px-1 rounded">Avatar</span>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="overlay-safe-zone" className="pointer-events-none absolute inset-0 z-30">
      {z.topPct > 0 && (
        <div
          style={{ height: `${z.topPct}%` }}
          className="absolute top-0 left-0 right-0 bg-amber-400/20 border-b border-dashed border-amber-300 flex items-end justify-center pb-0.5"
        >
          <span className="text-[9px] font-black uppercase tracking-wider text-amber-100 bg-black/60 px-1.5 rounded">UI top {z.topPct}%</span>
        </div>
      )}
      {z.bottomPct > 0 && (
        <div
          style={{ height: `${z.bottomPct}%` }}
          className="absolute bottom-0 left-0 right-0 bg-amber-400/20 border-t border-dashed border-amber-300 flex items-start justify-center pt-0.5"
        >
          <span className="text-[9px] font-black uppercase tracking-wider text-amber-100 bg-black/60 px-1.5 rounded">UI bottom {z.bottomPct}%</span>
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
          <span className="text-[8px] font-black uppercase text-amber-100 bg-black/60 px-1 rounded -rotate-90 whitespace-nowrap">
            {spec?.id === 'meta_fb_page_cover' ? 'Mobile crop' : `Rail ${z.rightPct}%`}
          </span>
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
    <div data-testid="overlay-crop-guides" className="pointer-events-none absolute inset-0 z-20">
      {feed4x5?.cropped && (
        <div
          style={{ left: `${feed4x5.xPct}%`, top: `${feed4x5.yPct}%`, width: `${feed4x5.wPct}%`, height: `${feed4x5.hPct}%` }}
          className="absolute border-2 border-dashed border-cyan-300/90"
        >
          <span className="absolute top-1 left-1 text-[9px] font-black uppercase text-cyan-100 bg-slate-950/75 px-1.5 py-0.5 rounded">Feed 4:5</span>
        </div>
      )}
      {grid3x4?.cropped && (
        <div
          style={{ left: `${grid3x4.xPct}%`, top: `${grid3x4.yPct}%`, width: `${grid3x4.wPct}%`, height: `${grid3x4.hPct}%` }}
          className="absolute border-2 border-dashed border-indigo-300/90"
        >
          <span className="absolute bottom-1 right-1 text-[9px] font-black uppercase text-indigo-100 bg-slate-950/75 px-1.5 py-0.5 rounded">Grid 3:4</span>
        </div>
      )}
    </div>
  );
}

function AvatarCircle({ url, name, size = 'w-8 h-8', square = false, ring = false }) {
  const inner = (
    <div className={`${size} ${square ? 'rounded-md' : 'rounded-full'} overflow-hidden bg-slate-900 text-white text-[10px] font-black flex items-center justify-center shrink-0`}>
      {url ? <img src={url} alt={name} className="w-full h-full object-cover" /> : String(name || 'B').slice(0, 2).toUpperCase()}
    </div>
  );
  if (!ring) return inner;
  return (
    <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-pink-500 to-purple-600 shrink-0">
      <div className="p-[1.5px] rounded-full bg-white">{inner}</div>
    </div>
  );
}

function CarouselControls({ count, index, onPrev, onNext, onSelect, showDots = true }) {
  if (count <= 1) return null;
  return (
    <>
      <button
        type="button"
        data-testid="button-carousel-prev"
        disabled={index === 0}
        onClick={onPrev}
        aria-label="Previous slide"
        className="absolute left-2 top-1/2 -translate-y-1/2 z-30 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-30 hover:bg-black/85"
      >
        <ChevronLeft size={15} />
      </button>
      <button
        type="button"
        data-testid="button-carousel-next"
        disabled={index >= count - 1}
        onClick={onNext}
        aria-label="Next slide"
        className="absolute right-2 top-1/2 -translate-y-1/2 z-30 w-7 h-7 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-30 hover:bg-black/85"
      >
        <ChevronRight size={15} />
      </button>
      {showDots && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 bg-black/45 px-2 py-1 rounded-full">
          {Array.from({ length: count }).map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSelect(i)}
              aria-label={`Slide ${i + 1}`}
              className={`h-1.5 rounded-full transition-all ${i === index ? 'bg-white w-3' : 'bg-white/50 w-1.5'}`}
            />
          ))}
        </div>
      )}
    </>
  );
}

function PhoneStatusBar({ dark = false }) {
  return (
    <div className={`px-4 pt-2 pb-1 flex items-center justify-between text-[10px] font-bold select-none ${dark ? 'bg-black text-white' : 'bg-white text-slate-900'}`}>
      <span>9:41</span>
      <div className="flex items-center gap-1.5">
        <span className="inline-flex items-end gap-[1.5px] h-2.5">
          <span className={`w-[2px] h-1 rounded-sm ${dark ? 'bg-white' : 'bg-slate-900'}`} />
          <span className={`w-[2px] h-1.5 rounded-sm ${dark ? 'bg-white' : 'bg-slate-900'}`} />
          <span className={`w-[2px] h-2 rounded-sm ${dark ? 'bg-white' : 'bg-slate-900'}`} />
          <span className={`w-[2px] h-2.5 rounded-sm ${dark ? 'bg-white' : 'bg-slate-900'}`} />
        </span>
        <span className="text-[9px]">5G</span>
        <span className={`inline-flex items-center w-4 h-2 rounded-[2px] border p-[1px] ${dark ? 'border-white/70' : 'border-slate-700'}`}>
          <span className={`block w-full h-full rounded-[1px] ${dark ? 'bg-white' : 'bg-slate-900'}`} />
        </span>
      </div>
    </div>
  );
}

function InstagramBottomNav({ dark = false, avatarUrl, displayName }) {
  return (
    <div className={`px-5 py-2.5 border-t flex items-center justify-between ${dark ? 'bg-black border-white/15 text-white' : 'bg-white border-slate-200 text-slate-900'}`}>
      <Home size={18} />
      <Search size={18} />
      <PlusSquare size={18} />
      <Clapperboard size={18} />
      <div className="w-5 h-5 rounded-full overflow-hidden border border-current/40 flex items-center justify-center bg-slate-200 text-[9px] font-bold text-slate-700">
        {avatarUrl ? <img src={avatarUrl} alt={displayName} className="w-full h-full object-cover" /> : <User size={11} />}
      </div>
    </div>
  );
}

function formatTs(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function AnnotationPinsOverlay({ pins = [], pinMode = false, onDropPin }) {
  if (!pinMode && !pins.length) return null;
  const handleClick = (e) => {
    if (!pinMode || !onDropPin) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const xPct = Math.round(Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)) * 10) / 10;
    const yPct = Math.round(Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)) * 10) / 10;
    onDropPin({ xPct, yPct });
  };
  return (
    <div
      data-testid="overlay-annotation-pins"
      onClick={handleClick}
      className={`absolute inset-0 z-40 ${pinMode ? 'cursor-crosshair bg-indigo-500/10' : 'pointer-events-none'}`}
    >
      {pins.map((p, idx) => {
        const tone = p.isDraft
          ? 'bg-indigo-600 text-white border-white'
          : p.resolutionStatus === 'addressed'
            ? 'bg-emerald-600 text-white border-white'
            : 'bg-amber-500 text-white border-white';
        return (
          <div
            key={p.key || idx}
            data-testid={`annotation-pin-${p.number || idx + 1}`}
            title={`${p.label || 'Feedback pin'}${p.instructions ? ` — ${p.instructions}` : ''} (${p.xPct}%, ${p.yPct}%)`}
            style={{ left: `${p.xPct}%`, top: `${p.yPct}%` }}
            className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 shadow-md text-[10px] font-black flex items-center justify-center ${tone}`}
          >
            {p.number || idx + 1}
          </div>
        );
      })}
    </div>
  );
}

function VersionCompareView({ api, item, activeAsset, previousVersions = [], placement }) {
  const [compareIdx, setCompareIdx] = useState(0);
  const prev = previousVersions[compareIdx] || previousVersions[0] || null;
  const currentMedia = useAssetMediaUrl(api, item?.clientId, item?.id, activeAsset);
  const prevMedia = useAssetMediaUrl(api, item?.clientId, item?.id, prev);

  if (!prev) {
    return (
      <div data-testid="panel-version-compare-empty" className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
        No previous revision is available to compare yet. Once a revised asset is uploaded, previous versions appear here side-by-side.
      </div>
    );
  }

  return (
    <div data-testid="panel-version-compare" className="space-y-3">
      {previousVersions.length > 1 && (
        <div className="flex items-center gap-2 text-xs">
          <span className="font-bold text-slate-600">Compare against:</span>
          <select
            value={compareIdx}
            onChange={e => setCompareIdx(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
          >
            {previousVersions.map((v, idx) => (
              <option key={idx} value={idx}>{v.compareLabel || `Revision ${v.revision ?? idx + 1}`}</option>
            ))}
          </select>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-3 py-1.5 border-b border-slate-100 flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-600">Previous · {prev.compareLabel || `rev ${prev.revision ?? '?'}`}</span>
            {prev.width > 0 && prev.height > 0 && <span className="text-slate-400">{prev.width}×{prev.height}</span>}
          </div>
          <div className="relative w-full bg-slate-950 aspect-square overflow-hidden">
            <MediaSurface asset={prev} mediaState={prevMedia} spec={placement} compact />
          </div>
        </div>
        <div className="rounded-2xl border border-indigo-200 bg-white overflow-hidden">
          <div className="px-3 py-1.5 border-b border-indigo-100 flex items-center justify-between text-[11px]">
            <span className="font-bold text-indigo-700">Current · rev {activeAsset?.revision ?? item?.revision ?? 1}</span>
            {activeAsset?.width > 0 && activeAsset?.height > 0 && <span className="text-slate-400">{activeAsset.width}×{activeAsset.height}</span>}
          </div>
          <div className="relative w-full bg-slate-950 aspect-square overflow-hidden">
            <MediaSurface asset={activeAsset} mediaState={currentMedia} spec={placement} compact />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function StudioCreativePreview({
  item,
  api,
  clientName = 'Brand',
  isClientView = false,
  isSubmittedSnapshot = false,
  snapshotPhase = null,
  selectedAssetId = null,
  canAnnotate = false,
  draftPins = [],
  onAddAnnotation = null,
  seekRequest = null,
  onActiveAssetChange = null,
  externalPinRequest = null,
}) {
  const deliverablePlacements = useMemo(() => resolveDeliverablePlacements(item), [item]);
  const [viewMode, setViewMode] = useState('platform'); // 'platform' | 'assets' | 'compare'
  const [pinMode, setPinMode] = useState(false);
  const videoRef = useRef(null);
  const [placementId, setPlacementId] = useState(() => deliverablePlacements[0]?.id || 'meta_ig_feed_portrait');
  const [requestedDevice, setRequestedDevice] = useState('mobile');
  const [igGridMode, setIgGridMode] = useState(false);
  const isFinalInitial = snapshotPhase === 'final' || item?.stage === 'final_approved' || item?.stage === 'awaiting_final' || isClientView;
  const [showSafeZone, setShowSafeZone] = useState(!isFinalInitial);
  const [showCropGuides, setShowCropGuides] = useState(false);
  const [slideIdx, setSlideIdx] = useState(0);
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [measuredDims, setMeasuredDims] = useState(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenMode, setFullscreenMode] = useState('media'); // 'media' | 'mockup'
  const [fullscreenZoomPct, setFullscreenZoomPct] = useState(100); // 100..300
  const touchStartX = useRef(null);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e) => { if (e.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  // Allow StudioReviewPanel's "Select on video / asset" button to activate pin mode directly.
  useEffect(() => {
    if (externalPinRequest?.seq) setPinMode(true);
  }, [externalPinRequest?.seq]);

  const hasFinalAssets = useMemo(() => (item?.assets || []).some(a => a.phase === 'final'), [item?.assets]);
  const [selectedPhase, setSelectedPhase] = useState(() => (isClientView ? 'all' : (hasFinalAssets ? 'final' : 'all')));

  useEffect(() => {
    setPlacementId(deliverablePlacements[0]?.id || 'meta_ig_feed_portrait');
    setSlideIdx(0);
    setIgGridMode(false);
    setCaptionExpanded(false);
    setMeasuredDims(null);
  }, [item?.id, item?.previewSpecId, deliverablePlacements[0]?.id]);

  const placement = PLACEMENT_BY_ID[placementId] || deliverablePlacements[0] || PLACEMENT_BY_ID.meta_ig_feed_portrait;
  const deviceInfo = useMemo(() => resolveDeviceForPlacement(placement, requestedDevice), [placement, requestedDevice]);
  const device = deviceInfo.device;

  const visibleAssets = useMemo(() => {
    const all = Array.isArray(item?.assets) ? item.assets : [];
    if (isClientView || selectedPhase === 'all') return all;
    const byPhase = all.filter(a => a.phase === selectedPhase);
    return byPhase.length ? byPhase : all;
  }, [item?.assets, isClientView, selectedPhase]);

  const { slides, reelCover, profilePhoto } = useMemo(() => organizeDeliverableMedia(visibleAssets), [visibleAssets]);
  useEffect(() => {
    if (!selectedAssetId) return;
    const idx = slides.findIndex(s => s.id === selectedAssetId);
    if (idx >= 0) {
      setSlideIdx(idx);
      setViewMode('platform');
    }
  }, [selectedAssetId, slides]);
  const clampedIdx = slides.length ? Math.min(slideIdx, slides.length - 1) : 0;
  const activeAsset = slides[clampedIdx] || reelCover || profilePhoto || null;
  const activeIsVideo = Boolean(
    activeAsset && (
      activeAsset.mediaKind === 'video'
      || String(activeAsset.mimeType || '').startsWith('video/')
      || /\.(mp4|webm)(\?|$)/i.test(String(activeAsset.url || activeAsset.fileName || ''))
    )
  );

  useEffect(() => {
    onActiveAssetChange?.({
      assetId: activeAsset?.id || null,
      slideNumber: slides.length > 1 ? clampedIdx + 1 : null,
      totalSlides: slides.length,
      isVideo: activeIsVideo,
    });
  }, [activeAsset?.id, clampedIdx, slides.length, activeIsVideo, onActiveAssetChange]);

  useEffect(() => {
    if (!seekRequest) return;
    if (seekRequest.assetId) {
      const idx = slides.findIndex(s => s.id === seekRequest.assetId);
      if (idx >= 0) setSlideIdx(idx);
    } else if (seekRequest.slideNumber >= 1 && seekRequest.slideNumber <= slides.length) {
      setSlideIdx(seekRequest.slideNumber - 1);
    }
    setViewMode('platform');
    if (typeof seekRequest.timestampSec === 'number') {
      const seek = () => {
        if (videoRef.current) {
          try {
            videoRef.current.currentTime = Math.max(0, seekRequest.timestampSec);
            videoRef.current.pause();
          } catch { /* ignore */ }
        }
      };
      setTimeout(seek, 120);
    }
  }, [seekRequest?.seq]);

  const submittedPins = useMemo(() => {
    const out = [];
    for (const round of item?.feedbackRounds || []) {
      for (const fb of round.items || []) {
        if (!fb?.pin) continue;
        if (fb.assetId && activeAsset?.id && fb.assetId !== activeAsset.id) continue;
        if (fb.slideNumber && slides.length > 1 && fb.slideNumber !== clampedIdx + 1) continue;
        out.push({
          key: `sub-${fb.id}`,
          xPct: fb.pin.xPct,
          yPct: fb.pin.yPct,
          number: fb.pin.number,
          label: `${fb.categoryLabel}: ${fb.optionLabel}`,
          instructions: fb.instructions,
          resolutionStatus: fb.resolutionStatus,
          isDraft: false,
        });
      }
    }
    return out;
  }, [item?.feedbackRounds, activeAsset?.id, slides.length, clampedIdx]);

  const visibleDraftPins = useMemo(() => {
    return (draftPins || []).filter(p => {
      if (p.assetId && activeAsset?.id && p.assetId !== activeAsset.id) return false;
      if (p.slideNumber && slides.length > 1 && p.slideNumber !== clampedIdx + 1) return false;
      return true;
    }).map((p, idx) => ({ ...p, key: `draft-${p.optionId || idx}`, isDraft: true }));
  }, [draftPins, activeAsset?.id, slides.length, clampedIdx]);

  const allOverlayPins = useMemo(() => [...submittedPins, ...visibleDraftPins], [submittedPins, visibleDraftPins]);

  const previousVersions = useMemo(() => {
    const list = [];
    if (Array.isArray(activeAsset?.history)) {
      for (const h of [...activeAsset.history].reverse()) {
        if (h.url || h.source === 'upload') {
          list.push({ ...activeAsset, ...h, compareLabel: `Previous rev ${h.revision ?? '?'}` });
        }
      }
    }
    for (const ph of ['reference', 'final']) {
      const snapAssets = item?.approvals?.[ph]?.snapshot?.assets || [];
      const match = snapAssets.find(a => a.id === activeAsset?.id && a.revision !== activeAsset?.revision);
      if (match && !list.some(v => v.revision === match.revision)) {
        list.push({ ...match, compareLabel: `${ph === 'reference' ? 'Reference' : 'Final'} snapshot rev ${match.revision}` });
      }
    }
    return list;
  }, [activeAsset, item?.approvals]);

  const handleCaptureTimestamp = () => {
    if (!onAddAnnotation) return;
    let sec = 0;
    if (videoRef.current) {
      sec = Math.round((Number(videoRef.current.currentTime) || 0) * 10) / 10;
      try { videoRef.current.pause(); } catch { /* ignore */ }
    }
    onAddAnnotation({
      kind: 'timestamp',
      timestampSec: sec,
      assetId: activeAsset?.id || null,
      slideNumber: slides.length > 1 ? clampedIdx + 1 : null,
    });
  };

  const primaryMedia = useAssetMediaUrl(api, item?.clientId, item?.id, activeAsset);
  const coverMedia = useAssetMediaUrl(api, item?.clientId, item?.id, reelCover);
  const avatarMedia = useAssetMediaUrl(api, item?.clientId, item?.id, profilePhoto);

  useEffect(() => {
    setMeasuredDims(null);
  }, [activeAsset?.id, activeAsset?.revision]);

  const handle = item?.profileHandle || `@${String(clientName || 'brand').toLowerCase().replace(/[^a-z0-9]+/g, '.')}`;
  const displayName = item?.profileName || clientName || 'Brand';
  const ctaLabel = item?.adCta ? (CTA_LABELS[item.adCta] || item.adCta) : (placement.sponsored ? 'Learn More' : '');
  const adHeadline = String(item?.adHeadline || '').trim();
  const displayDomain = formatDisplayDomain(item?.displayUrl, item?.destinationUrl);
  const isSponsored = Boolean(placement.sponsored || adHeadline || item?.adCta || item?.destinationUrl);

  const foldChars = device === 'desktop' ? (placement.foldDesktop || 150) : (placement.foldMobile || 125);
  const captionData = useMemo(
    () => formatCaptionPreview(item?.caption || '', item?.hashtags || [], {
      limit: placement.captionLimit || 2200,
      truncateAt: foldChars,
      maxHashtags: placement.maxHashtags || 30,
    }),
    [item?.caption, item?.hashtags, placement.captionLimit, foldChars, placement.maxHashtags]
  );

  const warnings = useMemo(
    () => evaluatePlacementWarnings(placement, item, activeAsset, measuredDims),
    [placement, item, activeAsset, measuredDims]
  );

  const isVertical9x16 = placement.ratio === '9:16';
  const onTouchStart = (e) => { touchStartX.current = e.touches?.[0]?.clientX ?? null; };
  const onTouchEnd = (e) => {
    if (touchStartX.current === null || slides.length <= 1) return;
    const dx = (e.changedTouches?.[0]?.clientX ?? touchStartX.current) - touchStartX.current;
    touchStartX.current = null;
    if (dx < -40) setSlideIdx(i => Math.min(slides.length - 1, i + 1));
    else if (dx > 40) setSlideIdx(i => Math.max(0, i - 1));
  };

  const renderMediaViewport = (aspectRatio, extraOverlay = null, compact = false) => (
    <div
      className="relative w-full bg-slate-950 overflow-hidden"
      style={{ aspectRatio }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <MediaSurface
        asset={activeAsset}
        mediaState={primaryMedia}
        spec={placement}
        compact={compact}
        nativeHud={true}
        overlayOffsetBottom={isVertical9x16}
        onDimensions={setMeasuredDims}
        videoRef={videoRef}
      />
      {extraOverlay}
      {showSafeZone && placement.safeZone && <SafeZoneOverlay spec={placement} />}
      {showCropGuides && placement.crops?.length > 0 && <CropGuidesOverlay spec={placement} />}
      <AnnotationPinsOverlay
        pins={allOverlayPins}
        pinMode={canAnnotate && pinMode && !activeIsVideo}
        onDropPin={({ xPct, yPct }) => {
          onAddAnnotation?.({
            kind: 'pin',
            xPct,
            yPct,
            assetId: activeAsset?.id || null,
            slideNumber: slides.length > 1 ? clampedIdx + 1 : null,
          });
          setPinMode(false);
        }}
      />
      {slides.length > 1 && (
        <CarouselControls
          count={slides.length}
          index={clampedIdx}
          onPrev={() => setSlideIdx(i => Math.max(0, i - 1))}
          onNext={() => setSlideIdx(i => Math.min(slides.length - 1, i + 1))}
          onSelect={setSlideIdx}
          showDots={!isVertical9x16}
        />
      )}
    </div>
  );

  const renderPlatformMockup = () => {
    const frameWidth = device === 'desktop' ? 'max-w-[560px]' : 'max-w-[340px]';

    // ---- YOUTUBE CHANNEL BANNER (2560x1440) ----
    if (placement.id === 'yt_channel_banner') {
      return (
        <div data-testid="mockup-yt_channel_banner" className="w-full max-w-[640px] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm text-slate-900">
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-800">YouTube Channel Banner · 2560×1440</span>
            <span className="text-[10px] font-semibold text-slate-500">All-device safe: 1546×423 · Desktop strip: 2560×423</span>
          </div>
          {renderMediaViewport('16 / 9')}
          <div className="px-4 py-3 flex items-center gap-3 bg-white border-t border-slate-100">
            <AvatarCircle url={avatarMedia.url} name={displayName} size="w-12 h-12" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-black text-slate-900 truncate">{displayName}</p>
              <p className="text-[11px] text-slate-500 truncate">{handle} · 48.2K subscribers · 142 videos</p>
            </div>
            <span className="px-3.5 py-1.5 rounded-full bg-slate-900 text-white text-[11px] font-bold shrink-0">Subscribe</span>
          </div>
          <div className="px-4 border-t border-slate-100 flex items-center gap-4 text-[11px] font-bold text-slate-500">
            <span className="py-2 border-b-2 border-slate-900 text-slate-900">Home</span>
            <span className="py-2">Videos</span>
            <span className="py-2">Shorts</span>
            <span className="py-2">Playlists</span>
          </div>
        </div>
      );
    }

    // ---- META: FACEBOOK PAGE COVER (851x315 desktop / 640x360 mobile) ----
    if (placement.id === 'meta_fb_page_cover') {
      const isMobileCover = device === 'mobile';
      return (
        <div data-testid="mockup-meta_fb_page_cover" className={`w-full ${isMobileCover ? 'max-w-[360px] rounded-[28px] border-[5px] border-slate-900' : 'max-w-[640px] rounded-2xl border border-slate-200'} bg-white overflow-hidden shadow-sm text-slate-900`}>
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-800">Facebook Page Cover · {isMobileCover ? '640×360 Mobile' : '851×315 Desktop'}</span>
            <span className="text-[10px] font-semibold text-slate-500">Safe crop: 640×315</span>
          </div>
          <div className="relative">
            {renderMediaViewport(isMobileCover ? '640 / 360' : '851 / 315')}
          </div>
          <div className="px-4 pb-3 pt-2 flex items-end justify-between gap-3 bg-white">
            <div className="flex items-end gap-3 min-w-0">
              <div className="-mt-9 relative z-30 rounded-full ring-4 ring-white">
                <AvatarCircle url={avatarMedia.url} name={displayName} size="w-16 h-16" />
              </div>
              <div className="min-w-0 pb-0.5">
                <p className="text-sm font-black text-slate-900 truncate">{displayName}</p>
                <p className="text-[11px] text-slate-500 truncate">18K followers · Brand Page</p>
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-lg bg-[#1877f2] text-white text-[11px] font-bold shrink-0">Follow</span>
          </div>
        </div>
      );
    }

    // ---- META: FACEBOOK EVENT COVER (1920x1005) ----
    if (placement.id === 'meta_fb_event_cover') {
      return (
        <div data-testid="mockup-meta_fb_event_cover" className={`w-full ${device === 'mobile' ? 'max-w-[360px]' : 'max-w-[600px]'} rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm text-slate-900`}>
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-800">Facebook Event Cover · 1920×1005 (1.91:1)</span>
          </div>
          {renderMediaViewport('1920 / 1005')}
          <div className="p-3.5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-red-600">UPCOMING EVENT</p>
              <p className="text-sm font-black text-slate-900 truncate mt-0.5">{item?.title || displayName}</p>
              <p className="text-[11px] text-slate-500 truncate">Hosted by {displayName}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="px-3 py-1.5 rounded-lg bg-[#e7f3ff] text-[#1877f2] text-[11px] font-bold">Interested</span>
              <span className="px-3 py-1.5 rounded-lg bg-[#1877f2] text-white text-[11px] font-bold">Going</span>
            </div>
          </div>
        </div>
      );
    }

    // ---- META: FACEBOOK GROUP COVER (1640x856) ----
    if (placement.id === 'meta_fb_group_cover') {
      return (
        <div data-testid="mockup-meta_fb_group_cover" className={`w-full ${device === 'mobile' ? 'max-w-[360px]' : 'max-w-[600px]'} rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm text-slate-900`}>
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-800">Facebook Group Cover · 1640×856</span>
            <span className="text-[10px] font-semibold text-slate-500">Center vertical safe: 1640×662</span>
          </div>
          {renderMediaViewport('1640 / 856')}
          <div className="px-4 py-3 flex items-center justify-between gap-3 bg-white border-t border-slate-100">
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900 truncate">{displayName} Community</p>
              <p className="text-[11px] text-slate-500">Public group · 12.6K members</p>
            </div>
            <span className="px-3 py-1.5 rounded-lg bg-[#1877f2] text-white text-[11px] font-bold shrink-0">Join group</span>
          </div>
        </div>
      );
    }

    // ---- X PROFILE HEADER BANNER (1500x500) ----
    if (placement.id === 'x_header_banner') {
      return (
        <div data-testid="mockup-x_header_banner" className={`w-full ${device === 'mobile' ? 'max-w-[360px] rounded-[28px] border-[5px] border-slate-900' : 'max-w-[620px] rounded-2xl border border-slate-200'} bg-white overflow-hidden shadow-sm text-slate-900`}>
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px]">
            <span className="font-bold text-slate-800">X Profile Header · 1500×500 (3:1)</span>
            <span className="text-[10px] font-semibold text-slate-500">Safe zone: 1500×360 + bottom-left avatar</span>
          </div>
          {renderMediaViewport('3 / 1')}
          <div className="px-4 pb-3.5 pt-2 bg-white">
            <div className="flex items-end justify-between gap-2">
              <div className="-mt-11 relative z-30 rounded-full ring-4 ring-white">
                <AvatarCircle url={avatarMedia.url} name={displayName} size="w-16 h-16" />
              </div>
              <span className="px-4 py-1.5 rounded-full bg-slate-900 text-white text-xs font-bold">Follow</span>
            </div>
            <p className="text-sm font-black text-slate-900 mt-1.5 truncate">{displayName}</p>
            <p className="text-xs text-slate-500 truncate">{handle}</p>
          </div>
        </div>
      );
    }

    // ---- INSTAGRAM PROFILE GRID 3:4 ----
    if (placement.channel === 'instagram' && igGridMode) {
      return (
        <div data-testid="preview-ig-grid" className="w-full max-w-[340px] rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
          <div className="p-3 flex items-center gap-3 border-b border-slate-100">
            <AvatarCircle url={avatarMedia.url} name={displayName} size="w-11 h-11" ring />
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate">{handle}</p>
              <p className="text-[11px] text-slate-500 truncate">{displayName}</p>
              <p className="text-[10px] text-slate-400">3:4 Profile Grid crop preview</p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-0.5 bg-slate-100 p-0.5">
            <div className="relative aspect-[3/4] bg-slate-900 overflow-hidden ring-2 ring-indigo-500">
              <MediaSurface asset={reelCover || activeAsset} mediaState={reelCover ? coverMedia : primaryMedia} spec={placement} controls={false} compact />
              {slides.length > 1 && <span className="absolute top-1 right-1 bg-black/60 text-white rounded px-1 py-0.5 text-[9px] font-bold"><Layers size={9} /></span>}
              {placement.id === 'meta_ig_reel' && <span className="absolute top-1 right-1 bg-black/60 text-white rounded px-1 py-0.5 text-[9px] font-bold"><Film size={9} /></span>}
            </div>
            {[1, 2, 3, 4, 5].map(n => (
              <div key={n} className="aspect-[3/4] bg-slate-200/70 flex items-center justify-center text-[10px] text-slate-400">Tile {n + 1}</div>
            ))}
          </div>
        </div>
      );
    }

    // ---- INSTAGRAM REEL (9:16) ----
    if (placement.id === 'meta_ig_reel') {
      return (
        <div data-testid="mockup-meta_ig_reel" className="w-full max-w-[300px] rounded-[34px] border-[6px] border-slate-900 bg-black overflow-hidden shadow-xl">
          <PhoneStatusBar dark />
          {renderMediaViewport('9 / 16', (
            <>
              <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/60 to-transparent z-10" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 via-black/40 to-transparent z-10" />
              <div className="pointer-events-none absolute top-11 left-3 right-3 z-20 flex items-center justify-between text-white drop-shadow">
                <span className="text-sm font-black tracking-tight">Reels</span>
                <Camera size={17} />
              </div>
              <div className="pointer-events-none absolute right-2.5 bottom-4 z-20 flex flex-col items-center gap-3.5 text-white drop-shadow">
                <span className="flex flex-col items-center gap-0.5"><Heart size={20} /><span className="text-[10px] font-semibold">12.4K</span></span>
                <span className="flex flex-col items-center gap-0.5"><MessageCircle size={20} /><span className="text-[10px] font-semibold">318</span></span>
                <span className="flex flex-col items-center gap-0.5"><Send size={19} /><span className="text-[10px] font-semibold">1.1K</span></span>
                <MoreHorizontal size={18} />
                <div className="w-6 h-6 rounded-md border-2 border-white overflow-hidden bg-slate-800">
                  {avatarMedia.url ? <img src={avatarMedia.url} alt="" className="w-full h-full object-cover" /> : <Music2 size={12} className="m-auto mt-1 text-white" />}
                </div>
              </div>
              <div className="pointer-events-none absolute bottom-3 left-3 right-12 z-20 text-white space-y-1.5 drop-shadow">
                <div className="flex items-center gap-1.5">
                  <AvatarCircle url={avatarMedia.url} name={displayName} size="w-7 h-7" ring />
                  <span className="text-xs font-bold truncate">{handle}</span>
                  <span className="text-[10px] font-bold border border-white/80 rounded-md px-2 py-0.5">Follow</span>
                </div>
                {isSponsored && <p className="text-[10px] font-semibold text-white/85">Sponsored</p>}
                {captionData.fullText && (
                  <p className="text-[11px] text-white/95 line-clamp-2 leading-snug">{captionData.fullText}</p>
                )}
                {ctaLabel && (
                  <div className="bg-[#0095f6] text-white text-[11px] font-bold px-3 py-1.5 rounded-lg flex items-center justify-between">
                    <span>{ctaLabel}</span>
                    <ChevronRight size={13} />
                  </div>
                )}
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/45 backdrop-blur-sm text-[10px] text-white/95 max-w-full">
                  <Music2 size={10} className="shrink-0" />
                  <span className="truncate">{displayName} · Original audio</span>
                </div>
              </div>
            </>
          ))}
          <InstagramBottomNav dark avatarUrl={avatarMedia.url} displayName={displayName} />
        </div>
      );
    }

    // ---- INSTAGRAM STORY (9:16) ----
    if (placement.id === 'meta_ig_story') {
      return (
        <div data-testid="mockup-meta_ig_story" className="w-full max-w-[300px] rounded-[34px] border-[6px] border-slate-900 bg-black overflow-hidden shadow-xl">
          <PhoneStatusBar dark />
          {renderMediaViewport('9 / 16', (
            <>
              <div className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-black/65 to-transparent z-10" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/70 to-transparent z-10" />
              <div className="pointer-events-none absolute top-11 left-2.5 right-2.5 z-20 space-y-2">
                <div className="flex gap-1">
                  {(slides.length > 1 ? slides : [0]).map((_, i) => (
                    <span key={i} className={`h-[2.5px] flex-1 rounded-full ${i <= clampedIdx ? 'bg-white' : 'bg-white/40'}`} />
                  ))}
                </div>
                <div className="flex items-center gap-2 text-white drop-shadow">
                  <AvatarCircle url={avatarMedia.url} name={displayName} size="w-7 h-7" ring />
                  <div className="min-w-0 flex-1 flex items-center gap-1.5">
                    <p className="text-xs font-bold truncate leading-tight">{handle}</p>
                    <p className="text-[10px] text-white/75 leading-tight shrink-0">{isSponsored ? 'Sponsored' : '2h'}</p>
                  </div>
                  <MoreHorizontal size={16} />
                  <X size={17} />
                </div>
              </div>
              <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-20 flex items-center gap-2.5">
                {ctaLabel ? (
                  <div className="w-full bg-white text-slate-900 text-xs font-bold py-2.5 rounded-full text-center shadow-md">
                    {ctaLabel}
                  </div>
                ) : (
                  <>
                    <div className="flex-1 rounded-full border border-white/70 bg-black/25 backdrop-blur-sm px-3.5 py-2 text-[11px] text-white/90">Send message</div>
                    <Heart size={20} className="text-white" />
                    <Send size={19} className="text-white" />
                  </>
                )}
              </div>
            </>
          ))}
        </div>
      );
    }

    // ---- INSTAGRAM FEED (1:1, 4:5) & CAROUSEL ----
    if (placement.channel === 'instagram') {
      const isMobileFrame = device !== 'desktop';
      return (
        <div
          data-testid={`mockup-${placement.id}`}
          className={`w-full ${isMobileFrame ? 'max-w-[360px] rounded-[34px] border-[6px] border-slate-900 shadow-xl' : 'max-w-[468px] rounded-xl border border-slate-200 shadow-sm'} bg-white overflow-hidden text-slate-900`}
        >
          {isMobileFrame && (
            <>
              <PhoneStatusBar />
              <div className="px-3.5 py-2 flex items-center justify-between border-b border-slate-100">
                <span className="font-serif italic font-black text-lg tracking-tight text-slate-900">Instagram</span>
                <div className="flex items-center gap-4 text-slate-800">
                  <Heart size={18} />
                  <Send size={17} />
                </div>
              </div>
            </>
          )}
          <div className="px-3 py-2.5 flex items-center gap-2.5 border-b border-slate-100">
            <AvatarCircle url={avatarMedia.url} name={displayName} size="w-8 h-8" ring />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 truncate leading-tight">{handle}</p>
              <p className="text-[10px] text-slate-500 truncate leading-tight">{isSponsored ? 'Sponsored' : displayName}</p>
            </div>
            {slides.length > 1 && (
              <span data-testid="badge-carousel-counter" className="text-[10px] font-bold bg-black/75 text-white px-2 py-0.5 rounded-full">
                {clampedIdx + 1}/{slides.length}
              </span>
            )}
            <MoreHorizontal size={16} className="text-slate-600 shrink-0" />
          </div>

          {renderMediaViewport(`${placement.w} / ${placement.h}`)}

          {isSponsored && (ctaLabel || adHeadline) && (
            <div className="px-3 py-2.5 bg-white border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="min-w-0">
                {adHeadline && <p className="text-xs font-bold text-slate-900 truncate">{adHeadline}</p>}
                {displayDomain && <p className="text-[10px] text-slate-500 truncate">{displayDomain}</p>}
              </div>
              {ctaLabel && (
                <span className="px-3 py-1.5 rounded-lg bg-[#0095f6] text-white text-[11px] font-bold shrink-0">{ctaLabel}</span>
              )}
            </div>
          )}

          {/* IG Engagement Bar + Carousel Dots */}
          <div className="px-3 pt-2.5 pb-1 flex items-center justify-between text-slate-900">
            <div className="flex items-center gap-4">
              <Heart size={20} />
              <MessageCircle size={20} />
              <Send size={19} />
            </div>
            {slides.length > 1 && (
              <div className="flex items-center gap-1">
                {slides.slice(0, 7).map((_, i) => (
                  <span key={i} className={`w-1.5 h-1.5 rounded-full ${i === clampedIdx ? 'bg-[#0095f6]' : 'bg-slate-300'}`} />
                ))}
              </div>
            )}
            <Bookmark size={20} />
          </div>

          {/* Caption + Hashtags */}
          <div className="px-3 pb-3 pt-1 space-y-1 text-xs text-slate-900">
            <p className="text-[11px] font-bold text-slate-900">1,240 likes</p>
            {captionData.fullText ? (
              <div data-testid="preview-caption-text" className="whitespace-pre-wrap break-words leading-relaxed">
                <span className="font-bold mr-1.5">{handle}</span>
                {captionExpanded || !captionData.isTruncated ? captionData.fullText : captionData.truncatedText}
                {captionData.isTruncated && (
                  <button
                    type="button"
                    data-testid="button-caption-toggle"
                    onClick={() => setCaptionExpanded(v => !v)}
                    className="ml-1 font-semibold text-slate-400 hover:text-slate-700"
                  >
                    {captionExpanded ? 'less' : 'more'}
                  </button>
                )}
              </div>
            ) : (
              <p className="text-slate-400 italic">No caption added yet.</p>
            )}
            <p className="text-[10px] text-slate-400 uppercase pt-0.5">Just now</p>
          </div>

          {isMobileFrame && <InstagramBottomNav avatarUrl={avatarMedia.url} displayName={displayName} />}
        </div>
      );
    }

    // ---- FACEBOOK RIGHT-COLUMN AD (Desktop-only) ----
    if (placement.id === 'meta_fb_right_column') {
      return (
        <div data-testid="mockup-meta_fb_right_column" className="w-full max-w-[300px] rounded-xl border border-slate-200 bg-slate-100/80 p-3 space-y-2 shadow-sm">
          <p className="text-[11px] font-bold text-slate-500">Sponsored</p>
          <div className="flex items-center gap-2.5 rounded-lg bg-white p-2 border border-slate-200/80">
            <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-900 shrink-0">
              <MediaSurface asset={activeAsset} mediaState={primaryMedia} spec={placement} controls={false} compact onDimensions={setMeasuredDims} />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">{adHeadline || item?.title || 'Ad headline'}</p>
              <p className="text-[10px] text-slate-500 truncate">{displayDomain || `${displayName.toLowerCase().replace(/\s+/g, '')}.com`}</p>
            </div>
          </div>
        </div>
      );
    }

    // ---- FACEBOOK REEL / STORY (9:16) ----
    if (placement.id === 'meta_fb_reel' || placement.id === 'meta_fb_story') {
      const isStory = placement.id === 'meta_fb_story';
      return (
        <div data-testid={`mockup-${placement.id}`} className="w-full max-w-[300px] rounded-[34px] border-[6px] border-slate-900 bg-black overflow-hidden shadow-xl">
          <PhoneStatusBar dark />
          {renderMediaViewport('9 / 16', (
            <>
              <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/60 to-transparent z-10" />
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-10" />
              {isStory ? (
                <div className="pointer-events-none absolute top-11 left-2.5 right-2.5 z-20 space-y-2">
                  <div className="flex gap-1">
                    {(slides.length > 1 ? slides : [0]).map((_, i) => (
                      <span key={i} className={`h-[2.5px] flex-1 rounded-full ${i <= clampedIdx ? 'bg-white' : 'bg-white/40'}`} />
                    ))}
                  </div>
                  <div className="flex items-center gap-2 text-white drop-shadow">
                    <AvatarCircle url={avatarMedia.url} name={displayName} size="w-7 h-7" />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold truncate leading-tight">{displayName}</p>
                      <p className="text-[10px] text-white/80 leading-tight">{isSponsored ? 'Sponsored · 🌐' : '1h · 🌐'}</p>
                    </div>
                    <MoreHorizontal size={16} />
                    <X size={17} />
                  </div>
                </div>
              ) : (
                <div className="pointer-events-none absolute right-2.5 bottom-4 z-20 flex flex-col items-center gap-3.5 text-white drop-shadow">
                  <span className="flex flex-col items-center gap-0.5"><ThumbsUp size={19} /><span className="text-[10px] font-semibold">412</span></span>
                  <span className="flex flex-col items-center gap-0.5"><MessageCircle size={19} /><span className="text-[10px] font-semibold">24</span></span>
                  <span className="flex flex-col items-center gap-0.5"><Share2 size={19} /><span className="text-[10px] font-semibold">Share</span></span>
                  <MoreHorizontal size={17} />
                </div>
              )}
              <div className="pointer-events-none absolute bottom-3 left-3 right-12 z-20 text-white space-y-1.5 drop-shadow">
                {!isStory && (
                  <div className="flex items-center gap-1.5">
                    <AvatarCircle url={avatarMedia.url} name={displayName} size="w-7 h-7" />
                    <span className="text-xs font-bold truncate">{displayName}</span>
                    <span className="text-[10px] font-bold text-[#4599ff]">· Follow</span>
                  </div>
                )}
                {captionData.fullText && !isStory && (
                  <p className="text-[11px] text-white/95 line-clamp-2 leading-snug">{captionData.fullText}</p>
                )}
                {ctaLabel && (
                  <div className="bg-[#1877f2] text-white text-[11px] font-bold px-3 py-1.5 rounded-lg text-center">{ctaLabel}</div>
                )}
              </div>
            </>
          ))}
        </div>
      );
    }

    // ---- FACEBOOK FEED / CAROUSEL / SPONSORED FEED AD ----
    if (placement.channel === 'facebook') {
      const isMobileFrame = device !== 'desktop';
      return (
        <div
          data-testid={`mockup-${placement.id}`}
          className={`w-full ${isMobileFrame ? 'max-w-[360px] rounded-[34px] border-[6px] border-slate-900 shadow-xl' : `${frameWidth} rounded-xl border border-slate-200 shadow-sm`} bg-white overflow-hidden text-slate-900`}
        >
          {isMobileFrame && (
            <>
              <PhoneStatusBar />
              <div className="px-3.5 py-2 flex items-center justify-between border-b border-slate-100">
                <span className="font-black text-xl tracking-tight text-[#1877f2]">facebook</span>
                <div className="flex items-center gap-2">
                  <span className="w-7 h-7 rounded-full bg-[#f0f2f5] flex items-center justify-center text-slate-800"><Search size={14} /></span>
                  <span className="w-7 h-7 rounded-full bg-[#f0f2f5] flex items-center justify-center text-slate-800"><MessageCircle size={14} /></span>
                </div>
              </div>
            </>
          )}
          {/* FB Header */}
          <div className="px-3.5 py-2.5 flex items-center gap-2.5">
            <AvatarCircle url={avatarMedia.url} name={displayName} size="w-9 h-9" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 truncate leading-tight">{displayName}</p>
              <p className="text-[10px] text-slate-500 flex items-center gap-1 leading-tight mt-0.5">
                <span>{isSponsored ? 'Sponsored' : 'Just now'}</span>
                <span>·</span>
                <Globe size={10} />
              </p>
            </div>
            {slides.length > 1 && (
              <span data-testid="badge-carousel-counter" className="text-[10px] font-bold bg-slate-900 text-white px-2 py-0.5 rounded-full">
                {clampedIdx + 1} / {slides.length}
              </span>
            )}
            <MoreHorizontal size={16} className="text-slate-500 shrink-0" />
          </div>

          {/* Copy ABOVE media */}
          <div className="px-3.5 pb-2.5 text-xs text-slate-800">
            {captionData.fullText ? (
              <div data-testid="preview-caption-text" className="whitespace-pre-wrap break-words leading-relaxed">
                {captionExpanded || !captionData.isTruncated ? captionData.fullText : captionData.truncatedText}
                {captionData.isTruncated && (
                  <button type="button" data-testid="button-caption-toggle" onClick={() => setCaptionExpanded(v => !v)} className="ml-1 font-bold text-slate-500 hover:underline">
                    {captionExpanded ? 'See less' : 'See more'}
                  </button>
                )}
              </div>
            ) : (
              <p className="text-slate-400 italic">No primary text added yet.</p>
            )}
          </div>

          {renderMediaViewport(`${placement.w} / ${placement.h}`)}

          {/* Link / Sponsored Headline + CTA Bar */}
          {(isSponsored || adHeadline || displayDomain || ctaLabel) && (
            <div className="px-3.5 py-2.5 bg-[#f0f2f5] border-t border-slate-200/70 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                {displayDomain && <p className="text-[10px] uppercase tracking-wide text-slate-500 truncate">{displayDomain}</p>}
                <p className="text-xs font-bold text-slate-900 truncate">{adHeadline || item?.title}</p>
                {item?.description && <p className="text-[11px] text-slate-600 truncate">{item.description}</p>}
              </div>
              {ctaLabel && (
                <span className="px-3 py-1.5 rounded-md bg-[#e4e6eb] text-slate-900 text-[11px] font-bold shrink-0">{ctaLabel}</span>
              )}
            </div>
          )}

          {/* FB Reactions summary */}
          <div className="px-3.5 py-1.5 flex items-center justify-between text-[10px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#1877f2] text-white"><ThumbsUp size={9} /></span>
              <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-red-500 text-white -ml-1.5"><Heart size={9} /></span>
              <span className="ml-0.5">248</span>
            </span>
            <span>32 comments · 14 shares</span>
          </div>

          {/* FB Footer */}
          <div className="px-2 py-1.5 border-t border-slate-200 grid grid-cols-3 text-slate-600 text-[11px] font-semibold">
            <span className="flex items-center justify-center gap-1.5 py-1"><ThumbsUp size={13} /> Like</span>
            <span className="flex items-center justify-center gap-1.5 py-1"><MessageCircle size={13} /> Comment</span>
            <span className="flex items-center justify-center gap-1.5 py-1"><Share2 size={13} /> Share</span>
          </div>
        </div>
      );
    }

    // ---- GOOGLE DISPLAY BANNERS (300x250, 728x90, 160x600) in web-slot chrome ----
    if (placement.banner) {
      const isLeaderboard = placement.id === 'google_banner_728x90';
      const isSkyscraper = placement.id === 'google_banner_160x600';
      return (
        <div data-testid={`mockup-${placement.id}`} className="w-full max-w-[580px] rounded-xl border border-slate-200 bg-slate-100 p-3 space-y-2">
          <div className="flex items-center justify-between text-[10px] text-slate-400 font-semibold">
            <span>Simulated web page slot · {placement.w}×{placement.h}</span>
            <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-500">AdChoices ⓘ</span>
          </div>
          <div className={`mx-auto ${isLeaderboard ? 'w-full max-w-[540px]' : isSkyscraper ? 'w-[160px]' : 'w-[300px] max-w-full'} bg-white border border-slate-300 shadow-sm overflow-hidden relative`}>
            {renderMediaViewport(`${placement.w} / ${placement.h}`, (
              <span className="pointer-events-none absolute top-1 left-1 z-20 px-1 py-0.5 rounded bg-amber-400 text-slate-950 text-[8px] font-black uppercase">Ad</span>
            ), true)}
          </div>
        </div>
      );
    }

    // ---- GOOGLE RESPONSIVE DISPLAY AD (1.91:1 & 1:1) ----
    if (placement.channel === 'google_display') {
      return (
        <div data-testid={`mockup-${placement.id}`} className={`w-full ${device === 'desktop' ? 'max-w-[460px]' : 'max-w-[320px]'} rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm`}>
          <div className="relative">
            {renderMediaViewport(`${placement.w} / ${placement.h}`)}
            <span className="pointer-events-none absolute top-2 right-2 z-20 px-1.5 py-0.5 rounded bg-white/90 text-slate-600 text-[9px] font-bold shadow-sm">AdChoices ⓘ</span>
          </div>
          <div className="p-3.5 space-y-2">
            <div className="flex items-start gap-2.5">
              <AvatarCircle url={avatarMedia.url} name={displayName} size="w-9 h-9" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-900 leading-snug line-clamp-2">{adHeadline || item?.title}</p>
                <p className="text-xs text-slate-600 line-clamp-2 mt-0.5">{item?.description || captionData.truncatedText || 'Ad description preview'}</p>
              </div>
            </div>
            <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-1.5 py-0.5 rounded border border-amber-500 text-amber-700 text-[9px] font-black uppercase shrink-0">Ad</span>
                <span className="text-[11px] text-slate-500 truncate">{displayDomain || displayName}</span>
              </div>
              <span className="px-3.5 py-1.5 rounded-full bg-blue-600 text-white text-[11px] font-bold shrink-0">{ctaLabel || 'Learn More'}</span>
            </div>
          </div>
        </div>
      );
    }

    // ---- YOUTUBE SHORTS (9:16) ----
    if (placement.id === 'yt_shorts') {
      return (
        <div data-testid="mockup-yt_shorts" className="w-full max-w-[300px] rounded-[34px] border-[6px] border-slate-900 bg-black overflow-hidden shadow-xl">
          <PhoneStatusBar dark />
          {renderMediaViewport('9 / 16', (
            <>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black/85 via-black/35 to-transparent z-10" />
              <div className="pointer-events-none absolute right-2.5 bottom-4 z-20 flex flex-col items-center gap-3.5 text-white drop-shadow">
                <span className="flex flex-col items-center gap-0.5"><ThumbsUp size={19} /><span className="text-[10px] font-semibold">2.4K</span></span>
                <span className="flex flex-col items-center gap-0.5"><ThumbsDown size={19} /><span className="text-[10px] font-semibold">Dislike</span></span>
                <span className="flex flex-col items-center gap-0.5"><MessageCircle size={19} /><span className="text-[10px] font-semibold">96</span></span>
                <span className="flex flex-col items-center gap-0.5"><Share2 size={18} /><span className="text-[10px] font-semibold">Share</span></span>
              </div>
              <div className="pointer-events-none absolute bottom-3 left-3 right-14 z-20 text-white space-y-1.5 drop-shadow">
                <div className="flex items-center gap-1.5">
                  <AvatarCircle url={avatarMedia.url} name={displayName} size="w-7 h-7" />
                  <span className="text-xs font-bold truncate">{handle}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-white text-slate-950 text-[10px] font-bold">Subscribe</span>
                </div>
                <p className="text-[11px] font-semibold line-clamp-2 leading-snug">{adHeadline || item?.title || captionData.truncatedText}</p>
                {ctaLabel && (
                  <div className="bg-[#065fd4] text-white text-[11px] font-bold px-3 py-1.5 rounded-full text-center">{ctaLabel}</div>
                )}
              </div>
            </>
          ))}
        </div>
      );
    }

    // ---- YOUTUBE IN-STREAM / VIDEO CARD (16:9) ----
    if (placement.id === 'yt_instream') {
      return (
        <div data-testid="mockup-yt_instream" className={`w-full ${frameWidth} rounded-xl border border-slate-200 bg-slate-950 overflow-hidden shadow-md text-white`}>
          {renderMediaViewport('16 / 9', (
            <>
              <div className="pointer-events-none absolute bottom-9 left-3 z-20 max-w-[65%] rounded-lg bg-slate-900/90 border border-white/15 p-2 flex items-center gap-2">
                <AvatarCircle url={avatarMedia.url} name={displayName} size="w-7 h-7" />
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold truncate">{adHeadline || item?.title}</p>
                  <p className="text-[9px] text-slate-300 truncate">{displayDomain || displayName}</p>
                </div>
                {ctaLabel && <span className="px-2 py-1 rounded bg-blue-600 text-[10px] font-bold shrink-0">{ctaLabel}</span>}
              </div>
              <div className="pointer-events-none absolute bottom-9 right-0 z-20 bg-black/80 border border-white/25 px-3 py-1.5 text-[10px] font-bold">
                Skip Ad ▸|
              </div>
              {/* YouTube player chrome */}
              <div className="pointer-events-none absolute bottom-0 left-0 right-0 z-20 bg-gradient-to-t from-black/90 to-transparent px-3 pb-2 pt-3 space-y-1">
                <div className="h-1 w-full rounded-full bg-white/25 overflow-hidden">
                  <div className="h-full w-1/3 bg-red-600" />
                </div>
                <div className="flex items-center justify-between text-[10px] text-white/90">
                  <span className="flex items-center gap-2"><Play size={11} /> <Volume2 size={11} /> <span className="px-1 rounded bg-amber-400 text-slate-950 font-black text-[8px]">Ad</span> 0:05 / 0:15</span>
                  <span>HD</span>
                </div>
              </div>
            </>
          ))}
        </div>
      );
    }

    // ---- YOUTUBE IN-FEED / DISCOVERY CARD (16:9) ----
    if (placement.id === 'yt_infeed') {
      return (
        <div data-testid="mockup-yt_infeed" className={`w-full ${device === 'desktop' ? 'max-w-[480px]' : 'max-w-[340px]'} rounded-xl border border-slate-200 bg-white overflow-hidden shadow-sm text-slate-900`}>
          {renderMediaViewport('16 / 9', (
            <span className="pointer-events-none absolute bottom-2 right-2 z-20 px-1.5 py-0.5 rounded bg-black/80 text-white text-[10px] font-bold">0:30</span>
          ))}
          <div className="p-3 flex items-start gap-2.5">
            <AvatarCircle url={avatarMedia.url} name={displayName} size="w-9 h-9" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="text-xs font-bold text-slate-900 line-clamp-2 leading-snug">{adHeadline || item?.title}</p>
              {item?.description && <p className="text-[11px] text-slate-600 line-clamp-2">{item.description}</p>}
              <p className="text-[10px] text-slate-500 flex items-center gap-1.5">
                {isSponsored && <span className="font-black text-slate-900">Sponsored</span>}
                <span>{displayName}</span>
                {displayDomain && <span>· {displayDomain}</span>}
              </p>
              {ctaLabel && (
                <div className="pt-1">
                  <span className="inline-block px-3 py-1 rounded-full bg-blue-50 text-blue-700 text-[11px] font-bold">{ctaLabel}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    // ---- LINKEDIN (Organic Feed, Carousel/Document, Sponsored Ad) ----
    const isLiMobile = device !== 'desktop';
    return (
      <div
        data-testid={`mockup-${placement.id}`}
        className={`w-full ${isLiMobile ? 'max-w-[360px] rounded-[34px] border-[6px] border-slate-900 shadow-xl' : `${frameWidth} rounded-xl border border-slate-200 shadow-sm`} bg-white overflow-hidden text-slate-900`}
      >
        {isLiMobile && (
          <>
            <PhoneStatusBar />
            <div className="px-3.5 py-2 flex items-center gap-2 border-b border-slate-100">
              <span className="w-6 h-6 rounded bg-[#0a66c2] text-white font-black text-xs flex items-center justify-center shrink-0">in</span>
              <div className="flex-1 rounded-md bg-[#eef3f8] px-2.5 py-1 text-[11px] text-slate-500 flex items-center gap-1.5">
                <Search size={11} /> Search
              </div>
              <MessageCircle size={17} className="text-slate-600 shrink-0" />
            </div>
          </>
        )}
        {/* LinkedIn Company Header */}
        <div className="px-3.5 py-3 flex items-start gap-2.5">
          <AvatarCircle url={avatarMedia.url} name={displayName} size="w-10 h-10" square />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-900 truncate leading-tight">{displayName}</p>
            <p className="text-[10px] text-slate-500 leading-tight mt-0.5">
              {placement.id === 'li_sponsored' ? 'Promoted' : '12,480 followers · 1h · 🌐'}
            </p>
          </div>
          <span className="text-[11px] font-bold text-[#0a66c2] shrink-0">+ Follow</span>
        </div>

        {/* Copy ABOVE media with ...more fold */}
        <div className="px-3.5 pb-2.5 text-xs text-slate-800">
          {captionData.fullText ? (
            <div data-testid="preview-caption-text" className="whitespace-pre-wrap break-words leading-relaxed">
              {captionExpanded || !captionData.isTruncated ? captionData.fullText : captionData.truncatedText}
              {captionData.isTruncated && (
                <button type="button" data-testid="button-caption-toggle" onClick={() => setCaptionExpanded(v => !v)} className="ml-1 font-semibold text-slate-500 hover:text-[#0a66c2]">
                  {captionExpanded ? 'less' : '...more'}
                </button>
              )}
            </div>
          ) : (
            <p className="text-slate-400 italic">No intro copy added yet.</p>
          )}
        </div>

        {/* LinkedIn Media or Carousel/Document Header */}
        {placement.id === 'li_carousel' && slides.length > 1 && (
          <div className="px-3.5 py-1.5 bg-slate-100 border-t border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-700">
            <span className="truncate">{item?.title || 'Document Carousel'}</span>
            <span data-testid="badge-carousel-counter" className="shrink-0">{clampedIdx + 1} / {slides.length}</span>
          </div>
        )}

        {renderMediaViewport(`${placement.w} / ${placement.h}`)}

        {/* LinkedIn Sponsored Headline + CTA bar */}
        {(placement.id === 'li_sponsored' || adHeadline || ctaLabel) && (
          <div className="px-3.5 py-2.5 bg-[#f3f6f8] border-t border-slate-200 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-900 truncate">{adHeadline || item?.title}</p>
              {displayDomain && <p className="text-[10px] text-slate-500 truncate">{displayDomain}</p>}
            </div>
            {ctaLabel && (
              <span className="px-3 py-1 rounded-full border border-[#0a66c2] text-[#0a66c2] text-[11px] font-bold shrink-0">
                {ctaLabel}
              </span>
            )}
          </div>
        )}

        {/* LinkedIn Reactions */}
        <div className="px-3.5 py-1.5 flex items-center justify-between text-[10px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-[#0a66c2] text-white"><ThumbsUp size={9} /></span>
            <span>142</span>
          </span>
          <span>18 comments · 9 reposts</span>
        </div>

        {/* LinkedIn Footer */}
        <div className="px-2 py-1.5 border-t border-slate-200 grid grid-cols-4 text-slate-600 text-[10px] font-semibold">
          <span className="flex items-center justify-center gap-1 py-1"><ThumbsUp size={12} /> Like</span>
          <span className="flex items-center justify-center gap-1 py-1"><MessageCircle size={12} /> Comment</span>
          <span className="flex items-center justify-center gap-1 py-1"><Repeat2 size={12} /> Repost</span>
          <span className="flex items-center justify-center gap-1 py-1"><Send size={12} /> Send</span>
        </div>
      </div>
    );
  };

  return (
    <section data-testid="panel-creative-preview" className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3 @3xl:p-4 space-y-3">
      {/* Top Bar: Mode Switcher + Preview Simulation & Draft/Submitted Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Sparkles size={14} className="text-indigo-600 shrink-0" />
          <span data-testid="badge-preview-simulation" className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[10px] font-black uppercase tracking-wider">
            Preview simulation
          </span>
          <span
            data-testid="badge-revision-status"
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
              isSubmittedSnapshot
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            {isSubmittedSnapshot ? `Submitted ${snapshotPhase || ''} rev ${item?.revision ?? ''}`.trim() : `Draft preview · rev ${item?.revision ?? 1}`}
          </span>
        </div>

        {/* In-Platform Preview vs Asset Viewer toggle + Full-screen */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            data-testid="button-preview-fullscreen"
            onClick={() => setFullscreen(true)}
            className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-[11px] font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
            title="Open full-screen preview (Esc to close)"
          >
            <Maximize2 size={11} /> Full-screen
          </button>
          <div role="tablist" aria-label="Preview view mode" className="flex rounded-xl bg-white border border-slate-200 p-0.5 text-[11px] font-bold">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'platform'}
            data-testid="button-mode-platform-preview"
            onClick={() => setViewMode('platform')}
            className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${viewMode === 'platform' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <Eye size={11} /> In-platform
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'assets'}
            data-testid="button-mode-asset-viewer"
            onClick={() => setViewMode('assets')}
            className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${viewMode === 'assets' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
          >
            <Images size={11} /> Assets ({(item?.assets || []).length})
          </button>
          {previousVersions.length > 0 && (
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'compare'}
              data-testid="button-mode-version-compare"
              onClick={() => setViewMode('compare')}
              className={`px-2.5 py-1 rounded-lg inline-flex items-center gap-1 ${viewMode === 'compare' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <Columns2 size={11} /> Compare
            </button>
          )}
        </div>
        </div>
      </div>

      {viewMode === 'assets' ? (
        <StudioAssetViewer item={item} api={api} isClientView={isClientView} />
      ) : viewMode === 'compare' ? (
        <VersionCompareView api={api} item={item} activeAsset={activeAsset} previousVersions={previousVersions} placement={placement} />
      ) : (
        <>
          {/* Selected placements pills + full catalog dropdown */}
          <div className="space-y-2">
            {deliverablePlacements.length > 0 && (
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Deliverable placements">
                {deliverablePlacements.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    aria-selected={placement.id === p.id}
                    data-testid={`button-placement-${p.id}`}
                    onClick={() => { setPlacementId(p.id); setIgGridMode(false); setCaptionExpanded(false); }}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                      placement.id === p.id
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50'
                    }`}
                  >
                    {p.shortLabel}
                  </button>
                ))}
              </div>
            )}

            {/* Controls bar: Placement selector, Device toggle, Phase toggle, Safe-zone / Crop guides */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                data-testid="select-preview-placement"
                aria-label="Preview placement"
                value={placement.id}
                onChange={e => { setPlacementId(e.target.value); setIgGridMode(false); setCaptionExpanded(false); }}
                className="flex-1 min-w-[180px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
              >
                {PLACEMENT_GROUPS.map(g => (
                  <optgroup key={g.id} label={g.label}>
                    {placementsForGroup(g.id).map(p => (
                      <option key={p.id} value={p.id}>{p.label} — {p.w}×{p.h}</option>
                    ))}
                  </optgroup>
                ))}
              </select>

              {/* Mobile / Desktop Device Switcher */}
              {deviceInfo.locked ? (
                <span
                  data-testid="badge-device-locked"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-600"
                >
                  {device === 'mobile' ? <Smartphone size={11} /> : <Monitor size={11} />}
                  {deviceInfo.lockLabel}
                </span>
              ) : (
                <div role="group" aria-label="Device preview frame" className="flex rounded-xl bg-white border border-slate-200 p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    data-testid="button-device-mobile"
                    aria-pressed={device === 'mobile'}
                    onClick={() => setRequestedDevice('mobile')}
                    className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 ${device === 'mobile' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    <Smartphone size={11} /> Mobile
                  </button>
                  <button
                    type="button"
                    data-testid="button-device-desktop"
                    aria-pressed={device === 'desktop'}
                    onClick={() => setRequestedDevice('desktop')}
                    className={`px-2 py-1 rounded-lg inline-flex items-center gap-1 ${device === 'desktop' ? 'bg-indigo-50 text-indigo-700' : 'text-slate-500 hover:text-slate-800'}`}
                  >
                    <Monitor size={11} /> Desktop
                  </button>
                </div>
              )}

              {placement.channel === 'instagram' && (
                <button
                  type="button"
                  data-testid="button-preview-mode-grid"
                  aria-pressed={igGridMode}
                  onClick={() => setIgGridMode(v => !v)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 ${igGridMode ? 'bg-indigo-50 text-indigo-700 border-indigo-300' : 'bg-white text-slate-600 border-slate-200'}`}
                >
                  <Grid3X3 size={11} /> Grid 3:4
                </button>
              )}

              {placement.safeZone && !igGridMode && (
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

              {placement.crops?.length > 0 && !igGridMode && (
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

              {canAnnotate && !activeIsVideo && !igGridMode && (
                <button
                  type="button"
                  data-testid="button-toggle-pin-mode"
                  aria-pressed={pinMode}
                  onClick={() => setPinMode(v => !v)}
                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border inline-flex items-center gap-1 ${pinMode ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'}`}
                >
                  <MapPin size={11} /> {pinMode ? 'Click image to pin...' : 'Pin feedback'}
                </button>
              )}

              {canAnnotate && activeIsVideo && !igGridMode && (
                <button
                  type="button"
                  data-testid="button-capture-video-timestamp"
                  onClick={handleCaptureTimestamp}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold border bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50 inline-flex items-center gap-1"
                >
                  <Clock size={11} /> Tag timestamp
                </button>
              )}

              {!isClientView && (
                <div className="flex items-center gap-1 text-[11px] ml-auto">
                  {[['final', 'Final'], ['reference', 'Reference'], ['all', 'All']].map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      data-testid={`button-preview-phase-${id}`}
                      onClick={() => { setSelectedPhase(id); setSlideIdx(0); }}
                      className={`px-2 py-0.5 rounded-full font-bold ${selectedPhase === id ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-slate-200'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Spec-Mismatch & Character-Limit Warnings */}
          {warnings.length > 0 && (
            <div data-testid="panel-spec-warnings" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 space-y-1">
              {warnings.map(w => (
                <p key={w.id} className={`text-[11px] flex items-start gap-1.5 ${w.severity === 'error' ? 'text-red-700 font-bold' : 'text-amber-800 font-semibold'}`}>
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                  <span>{w.message}</span>
                </p>
              ))}
            </div>
          )}

          {/* Platform-Faithful Mockup Canvas */}
          <div className="flex justify-center py-2 overflow-x-auto">
            {renderPlatformMockup()}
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
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1.5 border-t border-slate-200">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-semibold text-slate-700">{placement.w}×{placement.h} ({placement.ratio})</span>
              {placement.captionLimit && (
                <span className={captionData.overLimit ? 'text-red-600 font-bold' : ''}>
                  Copy: {captionData.charCount.toLocaleString()} / {placement.captionLimit.toLocaleString()}
                </span>
              )}
              {placement.headlineLimit && adHeadline && (
                <span className={Array.from(adHeadline).length > placement.headlineLimit ? 'text-red-600 font-bold' : ''}>
                  Headline: {Array.from(adHeadline).length} / {placement.headlineLimit}
                </span>
              )}
              {placement.maxHashtags && (
                <span className={captionData.overHashtagLimit ? 'text-red-600 font-bold' : ''}>
                  Hashtags: {captionData.hashtagCount} / {placement.maxHashtags}
                </span>
              )}
              {activeAsset?.sizeBytes && <span>File: {formatBytes(activeAsset.sizeBytes)}</span>}
              {activeAsset?.phase && (
                <span className="uppercase font-bold text-[10px] text-slate-500">{activeAsset.phase} asset</span>
              )}
            </div>
          </div>

          {/* Client approval view disclaimer */}
          {isClientView && (
            <p data-testid="notice-preview-disclaimer" role="note" className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-xl px-3 py-2 flex items-start gap-2">
              <Info size={13} className="text-indigo-600 mt-0.5 shrink-0" />
              <span>This preview is a spec-based visual simulation for approval review. Minor rendering differences may occur across devices and live platform updates.</span>
            </p>
          )}
          <p className="text-[10px] text-slate-400 flex items-center gap-1">
            <Eye size={10} /> {placement.note}
          </p>
        </>
      )}

      {/* Full-screen Preview Modal (Escape & Close controls) */}
      {fullscreen && (
        <div
          data-testid="modal-preview-fullscreen"
          role="dialog"
          aria-modal="true"
          aria-label={`Full-screen preview: ${item?.title || placement.label}`}
          className="fixed inset-0 z-[150] bg-slate-950/95 flex flex-col p-3 sm:p-5 overflow-y-auto"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setFullscreen(false); }}
        >
          <div className="w-full max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-white mb-3">
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">
                {item?.title || 'Creative preview'}
                {activeAsset?.label ? ` · ${activeAsset.label}` : ` · ${placement.label}`}
                {slides.length > 1 && ` · Slide ${clampedIdx + 1} / ${slides.length}`}
              </p>
              <p className="text-[11px] text-slate-300">{placement.w}×{placement.h} ({placement.ratio}) · {device === 'desktop' ? 'Desktop' : 'Mobile'}</p>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {activeAsset && (
                <div className="inline-flex rounded-full bg-white/10 p-0.5 text-[11px] font-bold border border-white/15">
                  <button
                    type="button"
                    data-testid="button-fullscreen-mode-media"
                    onClick={() => setFullscreenMode('media')}
                    className={`px-3 py-1 rounded-full transition-colors ${fullscreenMode === 'media' ? 'bg-white text-slate-950' : 'text-white/80 hover:text-white'}`}
                  >
                    Enlarged media
                  </button>
                  <button
                    type="button"
                    data-testid="button-fullscreen-mode-mockup"
                    onClick={() => setFullscreenMode('mockup')}
                    className={`px-3 py-1 rounded-full transition-colors ${fullscreenMode === 'mockup' ? 'bg-white text-slate-950' : 'text-white/80 hover:text-white'}`}
                  >
                    Platform mockup
                  </button>
                </div>
              )}
              {activeAsset && activeAsset?.mimeType !== 'application/pdf' && (
                <div className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/20 px-1.5 py-0.5 text-xs font-bold text-white" data-testid="controls-fullscreen-zoom">
                  <button
                    type="button"
                    data-testid="button-fullscreen-zoom-out"
                    disabled={fullscreenZoomPct <= 100}
                    onClick={() => setFullscreenZoomPct(z => Math.max(100, z - 25))}
                    aria-label="Zoom out"
                    className="w-6 h-6 rounded-full hover:bg-white/20 disabled:opacity-40 flex items-center justify-center"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    data-testid="button-fullscreen-zoom"
                    onClick={() => setFullscreenZoomPct(z => (z === 100 ? 175 : 100))}
                    className="px-1.5 text-[11px] tabular-nums hover:text-indigo-200"
                    title="Click to toggle 175% / 100% Fit"
                  >
                    {fullscreenZoomPct}%
                  </button>
                  <button
                    type="button"
                    data-testid="button-fullscreen-zoom-in"
                    disabled={fullscreenZoomPct >= 300}
                    onClick={() => setFullscreenZoomPct(z => Math.min(300, z + 25))}
                    aria-label="Zoom in"
                    className="w-6 h-6 rounded-full hover:bg-white/20 disabled:opacity-40 flex items-center justify-center"
                  >
                    +
                  </button>
                </div>
              )}
              {canAnnotate && fullscreenMode === 'media' && activeAsset && !activeIsVideo && (
                <button
                  type="button"
                  onClick={() => setPinMode(v => !v)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border inline-flex items-center gap-1 ${pinMode ? 'bg-indigo-600 text-white border-indigo-400' : 'bg-white/10 text-white border-white/20 hover:bg-white/20'}`}
                >
                  <MapPin size={12} /> {pinMode ? 'Click image to pin...' : 'Pin feedback'}
                </button>
              )}
              {placement.safeZone && fullscreenMode === 'mockup' && !igGridMode && (
                <button
                  type="button"
                  onClick={() => setShowSafeZone(v => !v)}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border ${showSafeZone ? 'bg-amber-400 text-slate-950 border-amber-300' : 'bg-white/10 text-white border-white/20'}`}
                >
                  Safe zone {showSafeZone ? 'ON' : 'OFF'}
                </button>
              )}
              <span className="text-[11px] text-slate-400 hidden sm:inline">Press Esc to close</span>
              <button
                type="button"
                data-testid="button-close-preview-fullscreen"
                onClick={() => { setFullscreen(false); setFullscreenZoomPct(100); }}
                aria-label="Close full-screen preview"
                className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold"
              >
                <X size={15} /> Close
              </button>
            </div>
          </div>
          <div className="flex-1 flex items-center justify-center w-full mx-auto py-1 relative min-h-0">
            {fullscreenMode === 'media' && activeAsset && primaryMedia?.url ? (
              <div
                data-testid="fullscreen-enlarged-media"
                className={`relative w-full h-[84vh] ${fullscreenZoomPct > 100 ? 'overflow-auto flex items-start justify-start p-4' : 'overflow-hidden flex items-center justify-center'}`}
              >
                {slides.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => { setSlideIdx(i => (i - 1 + slides.length) % slides.length); setFullscreenZoomPct(100); }}
                      aria-label="Previous slide"
                      className="fixed left-4 top-1/2 -translate-y-1/2 z-50 h-11 w-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center backdrop-blur"
                    >
                      <ChevronLeft size={22} />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setSlideIdx(i => (i + 1) % slides.length); setFullscreenZoomPct(100); }}
                      aria-label="Next slide"
                      className="fixed right-4 top-1/2 -translate-y-1/2 z-50 h-11 w-11 rounded-full bg-white/15 hover:bg-white/30 text-white flex items-center justify-center backdrop-blur"
                    >
                      <ChevronRight size={22} />
                    </button>
                  </>
                )}
                {activeAsset?.mimeType === 'application/pdf' || /\.pdf(\?|$)/i.test(primaryMedia.url) ? (
                  <iframe
                    title={activeAsset.label || 'PDF Preview'}
                    src={primaryMedia.url}
                    className="w-full max-w-6xl h-[82vh] rounded-xl bg-white border border-white/20 shadow-2xl mx-auto"
                  />
                ) : activeIsVideo ? (
                  <div className="flex flex-col items-center gap-3 mx-auto">
                    <video
                      ref={videoRef}
                      src={primaryMedia.url}
                      controls
                      playsInline
                      preload="auto"
                      style={{ height: '76vh', width: 'auto', maxWidth: '92vw' }}
                      className="rounded-xl shadow-2xl bg-black object-contain"
                    />
                    {canAnnotate && (
                      <button
                        type="button"
                        onClick={() => {
                          captureVideoTimestamp();
                          setFullscreen(false);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow"
                      >
                        <Clock size={13} /> Add feedback at current timestamp
                      </button>
                    )}
                  </div>
                ) : (
                  <div
                    className="relative inline-block mx-auto my-auto shrink-0 transition-transform duration-150"
                    style={{
                      transform: `scale(${fullscreenZoomPct / 100})`,
                      transformOrigin: fullscreenZoomPct > 100 ? 'top left' : 'center center',
                    }}
                    onDoubleClick={() => {
                      if (!pinMode) setFullscreenZoomPct(z => (z === 100 ? 175 : 100));
                    }}
                  >
                    <img
                      src={primaryMedia.url}
                      alt={activeAsset.label || item?.title || 'Enlarged creative preview'}
                      style={{ height: '82vh', width: 'auto', maxWidth: '92vw' }}
                      className={`block object-contain rounded-xl shadow-2xl ${!pinMode ? 'cursor-zoom-in' : ''}`}
                    />
                    <AnnotationPinsOverlay
                      pins={allOverlayPins}
                      pinMode={canAnnotate && pinMode}
                      onDropPin={({ xPct, yPct }) => {
                        onAddAnnotation?.({
                          kind: 'pin',
                          xPct,
                          yPct,
                          assetId: activeAsset?.id || null,
                          slideNumber: slides.length > 1 ? clampedIdx + 1 : null,
                        });
                        setPinMode(false);
                        setFullscreen(false);
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className={`w-full h-[84vh] ${fullscreenZoomPct > 100 ? 'overflow-auto flex items-start justify-start p-4' : 'flex items-center justify-center'}`}>
                <div
                  className="transition-transform duration-150"
                  style={{
                    transform: `scale(${fullscreenZoomPct / 100})`,
                    transformOrigin: fullscreenZoomPct > 100 ? 'top left' : 'center center',
                  }}
                >
                  {renderPlatformMockup()}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
