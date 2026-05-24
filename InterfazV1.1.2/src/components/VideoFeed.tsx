import React, { useState } from 'react';

interface VideoFeedProps {
  streamUrl: string;
}

export const VideoFeed: React.FC<VideoFeedProps> = ({ streamUrl }) => {
  const [error, setError] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const handleError = () => { setError(true); setLoaded(false); };
  const handleLoad = () => { setLoaded(true); setError(false); };

  return (
    <div
      className="relative w-full h-full bg-black overflow-hidden flex items-center justify-center"
      style={{ borderRadius: '10px', minHeight: 120 }}
    >
      {/* Live indicator */}
      {loaded && !error && (
        <div
          className="absolute z-20 flex items-center gap-1.5 px-2 py-1 rounded-full"
          style={{ top: 8, left: 8, background: '#f43f5e', boxShadow: '0 0 8px #f43f5e60' }}
        >
          <div className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span style={{ fontSize: '9px', fontWeight: 900, color: 'white', letterSpacing: '1.5px' }}>LIVE</span>
        </div>
      )}

      {/* Camera label */}
      <div
        className="absolute z-20 px-2 py-1 rounded"
        style={{ top: 8, right: 8, background: '#00000080', backdropFilter: 'blur(4px)', fontSize: '10px', fontWeight: 700, color: '#94a3b8' }}
      >
        📷 CH11 · Cámara
      </div>

      {/* Corner crosshairs */}
      {loaded && !error && (
        <>
          <div className="absolute top-2 left-2 w-5 h-5 border-t-2 border-l-2 border-cyan-400 rounded-tl z-10 opacity-50" />
          <div className="absolute top-2 right-2 w-5 h-5 border-t-2 border-r-2 border-cyan-400 rounded-tr z-10 opacity-50" />
          <div className="absolute bottom-2 left-2 w-5 h-5 border-b-2 border-l-2 border-cyan-400 rounded-bl z-10 opacity-50" />
          <div className="absolute bottom-2 right-2 w-5 h-5 border-b-2 border-r-2 border-cyan-400 rounded-br z-10 opacity-50" />
        </>
      )}

      {!error && streamUrl ? (
        <img
          src={streamUrl}
          alt="Live camera"
          className="w-full h-full object-cover"
          onError={handleError}
          onLoad={handleLoad}
          style={{ display: loaded ? 'block' : 'none' }}
        />
      ) : null}

      {/* Placeholder state */}
      {(error || !streamUrl || !loaded) && (
        <div className="flex flex-col items-center justify-center gap-3 text-center px-4 select-none absolute inset-0">
          {/* Scan lines */}
          <div className="absolute inset-0 pointer-events-none opacity-10"
            style={{
              backgroundImage: 'repeating-linear-gradient(0deg, transparent, transparent 2px, #00d4ff08 2px, #00d4ff08 4px)',
            }}
          />
          {/* Grid */}
          <div className="absolute inset-0 pointer-events-none opacity-5"
            style={{
              backgroundImage: 'linear-gradient(#00d4ff 1px, transparent 1px), linear-gradient(90deg, #00d4ff 1px, transparent 1px)',
              backgroundSize: '30px 30px',
            }}
          />

          <div className="relative z-10 flex flex-col items-center gap-2">
            <svg width="56" height="56" viewBox="0 0 72 72" fill="none">
              <rect x="6" y="18" width="60" height="42" rx="6" stroke="#00d4ff" strokeWidth="2" strokeDasharray="4 2" opacity="0.5" />
              <circle cx="36" cy="39" r="12" stroke="#00d4ff" strokeWidth="1.5" opacity="0.4" />
              <circle cx="36" cy="39" r="6" stroke="#00d4ff" strokeWidth="1.5" opacity="0.6" />
              <circle cx="36" cy="39" r="2" fill="#00d4ff" opacity="0.8" />
              <path d="M26 18 L30 9 L42 9 L46 18" stroke="#00d4ff" strokeWidth="1.5" opacity="0.4" />
            </svg>
            <p style={{ color: '#64748b', fontWeight: 700, fontSize: '12px' }}>
              {error ? 'Error de Stream' : 'Sin señal de video'}
            </p>
            <p style={{ color: '#334155', fontSize: '10px' }}>
              {streamUrl
                ? `Conectando a: ${streamUrl}`
                : 'Configura la URL del stream en el panel'}
            </p>
            <span style={{ color: '#00d4ff', fontSize: '10px', fontFamily: 'ui-monospace, monospace' }} className="animate-pulse">
              {error ? '[ SIGNAL LOST ]' : '[ WAITING FOR FEED ]'} ▮
            </span>
          </div>
        </div>
      )}

      {/* Loading spinner */}
      {!loaded && !error && streamUrl && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin" />
        </div>
      )}
    </div>
  );
};
