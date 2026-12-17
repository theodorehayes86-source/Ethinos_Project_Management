// Shared Creative Studio Asset Viewer & Media Surface.
// Supports authenticated uploads, direct browser-accessible media, alternate preview URLs,
// permission-respecting SharePoint/OneDrive embeds, and explicit private-network/NAS fallback states.
// Duplicated in pmt-mobile; keep in sync.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ChevronLeft, ChevronRight, Download, ExternalLink, FileText, Film,
  Image as ImageIcon, Layers, Lock, Maximize2, Pause, Play, RefreshCw, ShieldAlert, Volume2, VolumeX, WifiOff, X,
} from 'lucide-react';
import { classifyAssetSource, organizeDeliverableMedia } from './previewSpecs.js';
import { ASSET_KINDS, formatBytes, isHttps } from './core.js';
import { StampMeta } from './StudioTracker.jsx';

export function useAssetMediaUrl(api, clientId, deliverableId, asset) {
  const [state, setState] = useState({ url: null, loading: false, error: '', retryCount: 0 });
  const sourceInfo = useMemo(() => classifyAssetSource(asset), [asset]);

  useEffect(() => {
    if (!asset) {
      setState({ url: null, loading: false, error: '', retryCount: 0 });
      return;
    }
    if (asset.source !== 'upload') {
      setState({ url: sourceInfo.effectiveUrl || null, loading: false, error: '', retryCount: 0 });
      return;
    }
    if (!api?.fetchDeliverableAssetBlob) {
      setState({ url: null, loading: false, error: 'Authenticated media preview is unavailable in this view.', retryCount: 0 });
      return;
    }
    let alive = true;
    let objectUrl = null;
    setState(s => ({ url: null, loading: true, error: '', retryCount: s.retryCount }));
    api.fetchDeliverableAssetBlob(clientId, deliverableId, asset.id)
      .then(({ blob, mimeType }) => {
        if (!alive) return;
        const resolvedMime = (mimeType && mimeType !== 'application/octet-stream')
          ? mimeType
          : (asset.mimeType && asset.mimeType !== 'application/octet-stream' ? asset.mimeType : blob.type);
        const typedBlob = resolvedMime && blob.type !== resolvedMime
          ? new Blob([blob], { type: resolvedMime })
          : blob;
        objectUrl = URL.createObjectURL(typedBlob);
        setState(s => ({ url: objectUrl, loading: false, error: '', retryCount: s.retryCount }));
      })
      .catch((err) => {
        if (!alive) return;
        setState(s => ({ url: null, loading: false, error: err?.message || 'Could not load creative media.', retryCount: s.retryCount }));
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [api, clientId, deliverableId, asset?.id, asset?.revision, asset?.source, asset?.url, asset?.previewUrl, sourceInfo.effectiveUrl, state.retryCount]);

  const retry = () => setState(s => ({ ...s, retryCount: s.retryCount + 1 }));
  return { ...state, sourceInfo, retry };
}

function fmtVideoTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function ProductionVideoPlayer({ src, videoRef, className, alt, onDimensions, onError, compact = false, overlayOffsetBottom = false }) {
  const internalRef = useRef(null);
  const elRef = videoRef || internalRef;
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audioNotice, setAudioNotice] = useState('');

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setAudioNotice('');
  }, [src]);

  const togglePlay = async (e) => {
    if (e) e.stopPropagation();
    const v = elRef.current;
    if (!v) return;
    setAudioNotice('');
    if (v.paused || v.ended) {
      v.muted = muted;
      v.volume = muted ? 0 : (volume > 0 ? volume : 1);
      try {
        await v.play();
        setPlaying(true);
      } catch {
        // Autoplay/audio policy fallback: start muted and prompt user to unmute
        v.muted = true;
        setMuted(true);
        try {
          await v.play();
          setPlaying(true);
          setAudioNotice('Muted by browser — tap sound icon for audio');
        } catch {
          setAudioNotice('Tap play to start video');
        }
      }
    } else {
      v.pause();
      setPlaying(false);
    }
  };

  const toggleMute = (e) => {
    e.stopPropagation();
    const v = elRef.current;
    if (!v) return;
    const nextMuted = !muted;
    v.muted = nextMuted;
    if (!nextMuted) {
      const nextVol = volume > 0 ? volume : 1;
      v.volume = nextVol;
      setVolume(nextVol);
    }
    setMuted(nextMuted);
    setAudioNotice('');
  };

  const handleVolumeChange = (e) => {
    e.stopPropagation();
    const v = elRef.current;
    const nextVol = Number(e.target.value);
    setVolume(nextVol);
    const nextMuted = nextVol <= 0;
    setMuted(nextMuted);
    if (v) {
      v.volume = nextVol;
      v.muted = nextMuted;
    }
    setAudioNotice('');
  };

  const handleSeek = (e) => {
    e.stopPropagation();
    const v = elRef.current;
    if (!v || !duration) return;
    const next = Number(e.target.value);
    v.currentTime = next;
    setCurrentTime(next);
  };

  return (
    <div className="relative w-full h-full bg-black group" onClick={togglePlay}>
      <video
        ref={elRef}
        src={src}
        playsInline
        preload="auto"
        muted={muted}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (Number.isFinite(v.duration)) setDuration(v.duration);
          if (v.videoWidth > 0 && v.videoHeight > 0) onDimensions?.({ width: v.videoWidth, height: v.videoHeight });
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime || 0)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onVolumeChange={(e) => {
          setMuted(e.currentTarget.muted || e.currentTarget.volume === 0);
          if (!e.currentTarget.muted && e.currentTarget.volume > 0) setVolume(e.currentTarget.volume);
        }}
        onError={onError}
        className={`${className} cursor-pointer`}
        aria-label={alt}
      />

      {/* Center Play Overlay when paused */}
      {!playing && (
        <button
          type="button"
          data-testid="button-video-play"
          aria-label="Play video with audio"
          onClick={togglePlay}
          className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-1.5 bg-black/25 hover:bg-black/35 transition-colors"
        >
          <span className="w-12 h-12 rounded-full bg-black/70 backdrop-blur-sm border border-white/30 text-white flex items-center justify-center shadow-lg">
            <Play size={20} className="ml-0.5 fill-white" />
          </span>
          {!compact && (
            <span className="px-2.5 py-0.5 rounded-full bg-black/65 text-white text-[10px] font-bold backdrop-blur-sm">
              {muted ? 'Play muted' : 'Play with audio'}
            </span>
          )}
        </button>
      )}

      {audioNotice && (
        <div className="pointer-events-none absolute top-14 left-3 right-3 z-30 flex justify-center">
          <span className="px-2.5 py-1 rounded-full bg-black/80 text-white text-[10px] font-semibold">{audioNotice}</span>
        </div>
      )}

      {/* Interactive Scrubber, Play/Pause, Time & Audio Bar (clear of Reels header & bottom chrome) */}
      {!compact && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute left-2 right-2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-black/75 backdrop-blur-sm border border-white/20 text-white shadow ${
            overlayOffsetBottom ? 'top-2' : 'bottom-2'
          }`}
        >
          <button
            type="button"
            data-testid="button-video-toggle-play"
            aria-label={playing ? 'Pause video' : 'Play video'}
            onClick={togglePlay}
            className="p-0.5 text-white hover:text-indigo-200 shrink-0"
          >
            {playing ? <Pause size={12} /> : <Play size={12} className="fill-white" />}
          </button>
          <input
            type="range"
            aria-label="Seek video"
            min={0}
            max={duration || 1}
            step={0.1}
            value={Math.min(currentTime, duration || 1)}
            onChange={handleSeek}
            className="flex-1 min-w-[40px] h-1 accent-white cursor-pointer"
          />
          <span className="text-[9px] font-semibold tabular-nums text-white/90 shrink-0">
            {fmtVideoTime(currentTime)} / {fmtVideoTime(duration)}
          </span>
          <button
            type="button"
            data-testid="button-video-mute"
            aria-label={muted ? 'Unmute video audio' : 'Mute video audio'}
            onClick={toggleMute}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-[9px] font-bold shrink-0"
          >
            {muted ? <VolumeX size={11} /> : <Volume2 size={11} />}
            <span>{muted ? 'Muted' : 'Audio'}</span>
          </button>
          <input
            type="range"
            aria-label="Audio volume"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={handleVolumeChange}
            className="w-10 h-1 accent-white cursor-pointer hidden sm:block shrink-0"
          />
        </div>
      )}
    </div>
  );
}

export function MediaSurface({
  asset,
  mediaState,
  spec,
  alt,
  className = 'w-full h-full object-cover',
  controls = true,
  nativeHud = false,
  overlayOffsetBottom = false,
  onDimensions,
  onOpenLightbox,
  compact = false,
  videoRef = null,
}) {
  const [loadFailed, setLoadFailed] = useState(false);
  const srcInfo = mediaState?.sourceInfo || classifyAssetSource(asset);

  useEffect(() => {
    setLoadFailed(false);
  }, [asset?.id, asset?.revision, mediaState?.url, mediaState?.retryCount]);

  if (!asset) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-900/90 text-slate-300 p-3 text-center">
        <ImageIcon size={compact ? 16 : 22} className="text-slate-500 mb-1.5" />
        <p className="text-[11px] font-semibold">No creative asset attached yet</p>
        {spec?.w > 0 && <p className="text-[10px] text-slate-400 mt-0.5">{spec.w} × {spec.h} ({spec.ratio})</p>}
      </div>
    );
  }

  if (mediaState?.loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-500 text-xs font-semibold">
        Loading creative…
      </div>
    );
  }

  if (mediaState?.error || loadFailed) {
    return (
      <div data-testid="media-fallback-error" className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-200 p-4 text-center gap-2">
        <ShieldAlert size={compact ? 16 : 20} className="text-amber-400 shrink-0" />
        <p className="text-xs font-bold">{mediaState?.error || 'Media could not be loaded in preview'}</p>
        {!compact && (
          <p className="text-[11px] text-slate-400 max-w-[260px]">
            The source may require sign-in, have expired, or block browser embedding. Try retrying, opening the original link, or adding an alternate preview URL.
          </p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
          {mediaState?.retry && (
            <button type="button" onClick={() => { setLoadFailed(false); mediaState.retry(); }}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold inline-flex items-center gap-1">
              <RefreshCw size={11} /> Retry
            </button>
          )}
          {srcInfo.canOpenOriginal && (
            <a href={srcInfo.originalUrl} target="_blank" rel="noopener noreferrer"
              className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1">
              Open original <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>
    );
  }

  if (srcInfo.kind === 'nas_private') {
    return (
      <div data-testid="media-fallback-nas" className="w-full h-full flex flex-col items-center justify-center bg-slate-900 text-slate-100 p-4 text-center gap-1.5">
        <WifiOff size={compact ? 16 : 20} className="text-amber-400 shrink-0" />
        <p className="text-xs font-bold">{srcInfo.stateLabel}</p>
        {!compact && <p className="text-[11px] text-slate-300 max-w-[270px]">{srcInfo.helpText}</p>}
        {srcInfo.canOpenOriginal && (
          <a href={srcInfo.originalUrl} target="_blank" rel="noopener noreferrer"
            className="mt-1 px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-white text-[11px] font-semibold inline-flex items-center gap-1">
            Open original (office network) <ExternalLink size={11} />
          </a>
        )}
      </div>
    );
  }

  if (srcInfo.kind === 'sharepoint_auth') {
    return (
      <div data-testid="media-fallback-sharepoint" className="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-800 p-4 text-center gap-1.5">
        <Lock size={compact ? 16 : 20} className="text-indigo-600 shrink-0" />
        <p className="text-xs font-bold">{srcInfo.stateLabel}</p>
        {!compact && <p className="text-[11px] text-slate-500 max-w-[270px]">{srcInfo.helpText}</p>}
        {srcInfo.canOpenOriginal && (
          <a href={srcInfo.originalUrl} target="_blank" rel="noopener noreferrer"
            className="mt-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1">
            Open original <ExternalLink size={11} />
          </a>
        )}
      </div>
    );
  }

  if (srcInfo.kind === 'sharepoint_embed' && mediaState?.url) {
    return (
      <div data-testid="media-sharepoint-embed" className="w-full h-full flex flex-col bg-white">
        <iframe
          title={asset.label || 'SharePoint preview'}
          src={mediaState.url}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
          className="w-full flex-1 border-0"
        />
        {!compact && srcInfo.canOpenOriginal && (
          <div className="px-2.5 py-1 bg-slate-900 text-white text-[10px] flex items-center justify-between gap-2">
            <span className="truncate">{srcInfo.stateLabel}</span>
            <a href={srcInfo.originalUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-bold text-indigo-300 hover:text-white shrink-0">
              Open original <ExternalLink size={10} />
            </a>
          </div>
        )}
      </div>
    );
  }

  const isPdf = srcInfo.kind === 'upload_pdf' || srcInfo.kind === 'direct_pdf' || asset.mediaKind === 'pdf' || asset.kind === 'document';
  const isVideo = srcInfo.kind === 'upload_video' || srcInfo.kind === 'direct_video' || asset.mediaKind === 'video' || asset.kind === 'video' || String(asset.mimeType || '').startsWith('video/');
  const isImage = srcInfo.kind === 'upload_image' || srcInfo.kind === 'direct_image';

  if (isPdf && mediaState?.url) {
    return (
      <div className="w-full h-full flex flex-col bg-slate-100">
        <iframe
          title={asset.label || 'PDF Document'}
          src={mediaState.url}
          className="w-full flex-1 border-0 bg-white"
        />
        {!compact && (
          <div className="px-3 py-1.5 bg-slate-900 text-white text-[11px] flex items-center justify-between gap-2">
            <span className="truncate flex items-center gap-1.5"><FileText size={12} /> {asset.fileName || asset.label}</span>
            <a href={mediaState.url} download={asset.fileName || 'document.pdf'} className="inline-flex items-center gap-1 font-bold text-indigo-300 hover:text-white shrink-0">
              <Download size={11} /> PDF
            </a>
          </div>
        )}
      </div>
    );
  }

  if (isVideo && mediaState?.url) {
    if (nativeHud && controls) {
      return (
        <ProductionVideoPlayer
          src={mediaState.url}
          videoRef={videoRef}
          className={className}
          alt={alt || asset.altText || asset.label}
          onDimensions={onDimensions}
          onError={() => setLoadFailed(true)}
          compact={compact}
          overlayOffsetBottom={overlayOffsetBottom}
        />
      );
    }
    return (
      <video
        ref={videoRef}
        src={mediaState.url}
        controls={controls}
        playsInline
        preload="metadata"
        muted={!controls}
        loop={!controls}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v.videoWidth > 0 && v.videoHeight > 0) onDimensions?.({ width: v.videoWidth, height: v.videoHeight });
        }}
        onError={() => setLoadFailed(true)}
        className={className}
        aria-label={alt || asset.altText || asset.label}
      />
    );
  }

  if (isImage && mediaState?.url) {
    return (
      <img
        src={mediaState.url}
        alt={alt || asset.altText || asset.label}
        onLoad={(e) => {
          const img = e.currentTarget;
          if (img.naturalWidth > 0 && img.naturalHeight > 0) onDimensions?.({ width: img.naturalWidth, height: img.naturalHeight });
        }}
        onError={() => setLoadFailed(true)}
        onClick={onOpenLightbox ? () => onOpenLightbox(asset, mediaState.url) : undefined}
        className={`${className}${onOpenLightbox ? ' cursor-zoom-in' : ''}`}
      />
    );
  }

  return (
    <div data-testid="media-fallback-external" className="w-full h-full flex flex-col items-center justify-center bg-slate-50 text-slate-700 p-4 text-center gap-1.5">
      <ExternalLink size={compact ? 16 : 20} className="text-indigo-600 shrink-0" />
      <p className="text-xs font-bold break-words max-w-[240px]">{asset.label}</p>
      {!compact && <p className="text-[11px] text-slate-500 max-w-[260px]">{srcInfo.helpText}</p>}
      {srcInfo.canOpenOriginal && (
        <a href={srcInfo.originalUrl} target="_blank" rel="noopener noreferrer"
          className="mt-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold inline-flex items-center gap-1">
          Open original <ExternalLink size={11} />
        </a>
      )}
    </div>
  );
}

function ThumbnailTile({ asset, api, clientId, deliverableId, active, onSelect }) {
  const media = useAssetMediaUrl(api, clientId, deliverableId, asset);
  const srcInfo = media.sourceInfo;
  const isImg = (srcInfo.kind === 'upload_image' || srcInfo.kind === 'direct_image') && media.url;
  const isVid = srcInfo.kind === 'upload_video' || srcInfo.kind === 'direct_video';
  const isPdf = srcInfo.kind === 'upload_pdf' || srcInfo.kind === 'direct_pdf' || asset.kind === 'document';

  return (
    <button
      type="button"
      data-testid={`thumb-asset-${asset.id}`}
      onClick={onSelect}
      className={`group relative rounded-xl border overflow-hidden text-left transition-all ${
        active ? 'border-indigo-600 ring-2 ring-indigo-500/30 bg-indigo-50/40' : 'border-slate-200 bg-white hover:border-slate-300'
      }`}
    >
      <div className="aspect-square w-full bg-slate-100 flex items-center justify-center overflow-hidden relative">
        {isImg ? (
          <img src={media.url} alt={asset.altText || asset.label} className="w-full h-full object-cover" />
        ) : isVid ? (
          <div className="flex flex-col items-center justify-center text-slate-600 p-2 text-center">
            <Film size={20} className="text-indigo-600 mb-1" />
            <span className="text-[10px] font-bold">Video</span>
          </div>
        ) : isPdf ? (
          <div className="flex flex-col items-center justify-center text-slate-600 p-2 text-center">
            <FileText size={20} className="text-red-500 mb-1" />
            <span className="text-[10px] font-bold">PDF</span>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center text-slate-500 p-2 text-center">
            {srcInfo.kind === 'nas_private' ? <WifiOff size={18} className="text-amber-600 mb-1" /> : <ExternalLink size={18} className="text-indigo-500 mb-1" />}
            <span className="text-[9px] font-bold truncate max-w-full px-1">{srcInfo.kind === 'nas_private' ? 'NAS' : 'Link'}</span>
          </div>
        )}
        <span className={`absolute top-1 left-1 px-1.5 py-0.5 rounded text-[8px] font-black uppercase tracking-wider ${
          asset.phase === 'final' ? 'bg-emerald-600 text-white' : 'bg-slate-800/80 text-white'
        }`}>
          {asset.phase === 'final' ? 'Final' : 'Ref'}
        </span>
        {typeof asset.slideOrder === 'number' && (
          <span className="absolute top-1 right-1 px-1.5 py-0.5 rounded bg-black/70 text-white text-[9px] font-bold">
            #{asset.slideOrder}
          </span>
        )}
      </div>
      <div className="px-2 py-1.5">
        <p className="text-[11px] font-semibold text-slate-800 truncate">{asset.label}</p>
        <p className="text-[9px] text-slate-400 truncate">
          {ASSET_KINDS.find(k => k.id === asset.kind)?.label || asset.kind}
          {asset.sizeBytes ? ` · ${formatBytes(asset.sizeBytes)}` : ''}
        </p>
      </div>
    </button>
  );
}

export default function StudioAssetViewer({ item, api, isClientView = false }) {
  const allAssets = useMemo(() => {
    const raw = Array.isArray(item?.assets) ? item.assets : [];
    return organizeDeliverableMedia(raw).slides.concat(
      raw.filter(a => a.kind === 'cover' || a.kind === 'profile_photo')
    );
  }, [item?.assets]);

  const finalAssets = useMemo(() => allAssets.filter(a => a.phase === 'final'), [allAssets]);
  const refAssets = useMemo(() => allAssets.filter(a => a.phase === 'reference'), [allAssets]);
  const [phaseTab, setPhaseTab] = useState(() => (finalAssets.length > 0 ? 'final' : 'all'));
  const [idx, setIdx] = useState(0);
  const [lightbox, setLightbox] = useState(null);
  const [lightboxZoom, setLightboxZoom] = useState(100);
  const touchStartX = useRef(null);

  const visible = useMemo(() => {
    if (phaseTab === 'final') return finalAssets;
    if (phaseTab === 'reference') return refAssets;
    return allAssets;
  }, [phaseTab, finalAssets, refAssets, allAssets]);

  const safeIdx = visible.length ? Math.min(idx, visible.length - 1) : 0;
  const active = visible[safeIdx] || null;
  const media = useAssetMediaUrl(api, item?.clientId, item?.id, active);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e) => {
      if (e.key === 'Escape') setLightbox(null);
      if (e.key === 'ArrowRight' && visible.length > 1) setIdx(i => Math.min(visible.length - 1, i + 1));
      if (e.key === 'ArrowLeft' && visible.length > 1) setIdx(i => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox, visible.length]);

  if (!allAssets.length) {
    return (
      <div data-testid="panel-asset-viewer" className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs text-slate-400">
        No assets attached to this deliverable yet.
      </div>
    );
  }

  return (
    <div data-testid="panel-asset-viewer" className="space-y-3">
      {/* Phase separation bar (Final vs Reference) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {[
            ['all', `All (${allAssets.length})`],
            ['final', `Final (${finalAssets.length})`],
            ['reference', `Reference (${refAssets.length})`],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              data-testid={`button-viewer-phase-${id}`}
              onClick={() => { setPhaseTab(id); setIdx(0); }}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors ${
                phaseTab === id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {visible.length > 1 && (
          <span className="text-[11px] font-bold text-slate-500">
            {safeIdx + 1} / {visible.length}
          </span>
        )}
      </div>

      {/* Main Viewer Stage with touch swipe & prev/next */}
      {active ? (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
          <div className="px-3 py-2 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${
                active.phase === 'final' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}>
                {active.phase === 'final' ? 'Final asset' : 'Reference asset'}
              </span>
              {typeof active.slideOrder === 'number' && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-black">Slide #{active.slideOrder}</span>
              )}
              <span className="text-xs font-bold text-slate-900 truncate">{active.label}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(media.url || (['direct_image', 'direct_video', 'direct_pdf', 'sharepoint_embed'].includes(media.sourceInfo?.kind) && active.url)) && (
                <button
                  type="button"
                  data-testid="button-open-lightbox"
                  onClick={() => setLightbox({ asset: active, url: media.url || active.url, mediaState: media })}
                  className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                >
                  <Maximize2 size={11} /> Full-screen
                </button>
              )}
              {isHttps(active.url) && (
                <a
                  href={active.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-indigo-700 inline-flex items-center gap-1"
                >
                  Open original <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>

          <div
            className="relative w-full bg-slate-950 flex items-center justify-center min-h-[240px] max-h-[420px] overflow-hidden"
            onTouchStart={(e) => { touchStartX.current = e.touches?.[0]?.clientX ?? null; }}
            onTouchEnd={(e) => {
              if (touchStartX.current === null || visible.length <= 1) return;
              const dx = (e.changedTouches?.[0]?.clientX ?? touchStartX.current) - touchStartX.current;
              touchStartX.current = null;
              if (dx < -40) setIdx(i => Math.min(visible.length - 1, i + 1));
              else if (dx > 40) setIdx(i => Math.max(0, i - 1));
            }}
          >
            <div className="w-full h-[320px] flex items-center justify-center">
              <MediaSurface
                asset={active}
                mediaState={media}
                className="max-w-full max-h-full object-contain"
                controls={true}
                onOpenLightbox={(a, url) => setLightbox({ asset: a, url })}
              />
            </div>

            {visible.length > 1 && (
              <>
                <button
                  type="button"
                  data-testid="button-viewer-prev"
                  disabled={safeIdx === 0}
                  onClick={() => setIdx(i => Math.max(0, i - 1))}
                  aria-label="Previous asset"
                  className="absolute left-2 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-30 hover:bg-black/85"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  type="button"
                  data-testid="button-viewer-next"
                  disabled={safeIdx >= visible.length - 1}
                  onClick={() => setIdx(i => Math.min(visible.length - 1, i + 1))}
                  aria-label="Next asset"
                  className="absolute right-2 top-1/2 -translate-y-1/2 z-20 w-8 h-8 rounded-full bg-black/65 text-white flex items-center justify-center disabled:opacity-30 hover:bg-black/85"
                >
                  <ChevronRight size={16} />
                </button>
              </>
            )}
          </div>

          {/* Asset details footer */}
          <div className="px-3 py-2 bg-slate-50 border-t border-slate-100 space-y-1 text-[11px] text-slate-600">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-slate-700">{media.sourceInfo.stateLabel}</span>
              {media.sourceInfo.usingAlternatePreview && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-bold">Using alternate preview link</span>
              )}
              {active.width && active.height && <span>{active.width}×{active.height}px</span>}
              {active.sizeBytes && <span>{formatBytes(active.sizeBytes)}</span>}
            </div>
            {(active.uploadedAt || active.updatedAt || active.uploadedByName) && (
              <div>
                <StampMeta
                  prefix="Uploaded"
                  at={active.uploadedAt || active.updatedAt}
                  actorName={active.uploadedByName}
                  actorSide={active.uploadedBySide}
                />
              </div>
            )}
            {active.altText && <p><span className="font-bold text-slate-400 uppercase text-[9px]">Alt text:</span> {active.altText}</p>}
            {!isClientView && active.slideNote && (
              <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 flex items-center gap-1">
                <Lock size={10} className="shrink-0" /> <b>Internal note:</b> {active.slideNote}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-400 text-center py-6">No {phaseTab} assets in this deliverable.</p>
      )}

      {/* Thumbnail strip */}
      {visible.length > 1 && (
        <div className="grid grid-cols-3 @xl:grid-cols-4 gap-2">
          {visible.map((a, i) => (
            <ThumbnailTile
              key={a.id || i}
              asset={a}
              api={api}
              clientId={item.clientId}
              deliverableId={item.id}
              active={i === safeIdx}
              onSelect={() => setIdx(i)}
            />
          ))}
        </div>
      )}

      {/* Universal Full-screen Lightbox (images, videos, PDFs, banners, embeds) */}
      {lightbox && active && (
        <div
          data-testid="modal-asset-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={active.label || 'Full-screen preview'}
          className="fixed inset-0 z-[150] bg-slate-950/95 flex flex-col items-center justify-center p-4"
          onMouseDown={(e) => { if (e.target === e.currentTarget) setLightbox(null); }}
        >
          <div className="w-full max-w-6xl flex items-center justify-between text-white mb-3 gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold truncate">
                {active.label}
                {visible.length > 1 ? ` (${safeIdx + 1} / ${visible.length})` : ''}
              </p>
              {active.altText && <p className="text-xs text-slate-300 truncate">{active.altText}</p>}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <div className="inline-flex items-center gap-1 rounded-full bg-white/10 border border-white/20 px-1.5 py-0.5 text-xs font-bold text-white" data-testid="controls-lightbox-zoom">
                <button
                  type="button"
                  disabled={lightboxZoom <= 100}
                  onClick={() => setLightboxZoom(z => Math.max(100, z - 25))}
                  aria-label="Zoom out"
                  className="w-6 h-6 rounded-full hover:bg-white/20 disabled:opacity-40 flex items-center justify-center"
                >
                  −
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxZoom(z => (z === 100 ? 175 : 100))}
                  className="px-1.5 text-[11px] tabular-nums hover:text-indigo-200"
                >
                  {lightboxZoom}%
                </button>
                <button
                  type="button"
                  disabled={lightboxZoom >= 300}
                  onClick={() => setLightboxZoom(z => Math.min(300, z + 25))}
                  aria-label="Zoom in"
                  className="w-6 h-6 rounded-full hover:bg-white/20 disabled:opacity-40 flex items-center justify-center"
                >
                  +
                </button>
              </div>
              {visible.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={safeIdx === 0}
                    onClick={() => setIdx(i => Math.max(0, i - 1))}
                    aria-label="Previous asset"
                    className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white disabled:opacity-30"
                  >
                    <ChevronLeft size={16} />
                  </button>
                  <button
                    type="button"
                    disabled={safeIdx >= visible.length - 1}
                    onClick={() => setIdx(i => Math.min(visible.length - 1, i + 1))}
                    aria-label="Next asset"
                    className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white disabled:opacity-30"
                  >
                    <ChevronRight size={16} />
                  </button>
                </>
              )}
              <span className="text-[11px] text-slate-400 hidden sm:inline">Press Esc to close</span>
              <button
                type="button"
                data-testid="button-close-lightbox"
                onClick={() => setLightbox(null)}
                aria-label="Close full-screen preview"
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-bold shrink-0"
              >
                <X size={15} /> Close
              </button>
            </div>
          </div>
          <div className={`w-full max-w-6xl h-[82dvh] rounded-2xl bg-black/50 border border-white/10 ${lightboxZoom > 100 ? 'overflow-auto flex items-start justify-start p-4' : 'overflow-hidden flex items-center justify-center'}`}>
            <div
              className="w-full h-full flex items-center justify-center transition-transform duration-150"
              style={{
                transform: `scale(${lightboxZoom / 100})`,
                transformOrigin: lightboxZoom > 100 ? 'top left' : 'center center',
              }}
              onDoubleClick={() => setLightboxZoom(z => (z === 100 ? 175 : 100))}
            >
              <MediaSurface
                asset={active}
                mediaState={media}
                className="max-w-full max-h-full w-full h-full object-contain"
                controls={true}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
