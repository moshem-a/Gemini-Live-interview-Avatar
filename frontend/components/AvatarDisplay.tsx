import React, { useState } from 'react';

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  hasVideo: boolean;
  isConnected: boolean;
  isLoading: boolean;
  error: string | null;
  /** Poster image shown before/while connecting (data URL or http URL). */
  avatarSrc: string;
  /** Status label shown when idle/connecting/connected. */
  statusLabel?: string;
  /** Voice-only: pulse the poster while the interviewer is speaking. */
  speaking?: boolean;
}

export const AvatarDisplay: React.FC<Props> = ({
  videoRef, hasVideo, isConnected, isLoading, error, avatarSrc, statusLabel, speaking,
}) => {
  const [aspectRatio, setAspectRatio] = useState<number>(0.5625); // default 9:16

  return (
    <div className={`relative transition-all duration-500 rounded-[28px] overflow-hidden flex-shrink-0 bg-slate-100 dark:bg-slate-900 ring-1 ring-black/5 dark:ring-white/10 ${isConnected ? 'shadow-[0_0_60px_-10px_rgba(99,102,241,0.5)]' : 'shadow-card'}`}
      style={{
        width: '100%',
        maxWidth: `min(85vw, 70%, 80vh * ${aspectRatio})`,
        aspectRatio: aspectRatio
      }}>

      <video
        ref={videoRef as React.RefObject<HTMLVideoElement>}
        className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${hasVideo ? 'opacity-100' : 'opacity-0'}`}
        playsInline
        autoPlay
      />

      {avatarSrc && (
        <img
          src={avatarSrc}
          alt="AI Avatar"
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth && naturalHeight) {
              setAspectRatio(naturalWidth / naturalHeight);
            }
          }}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 ${hasVideo ? 'opacity-0' : 'opacity-100'}`}
        />
      )}

      {/* Voice-only speaking indicator (only when no video avatar is playing). */}
      {!hasVideo && isConnected && (
        <div className="absolute bottom-20 left-1/2 -translate-x-1/2 flex items-end gap-1 h-8 z-40 pointer-events-none">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              className={`w-1.5 rounded-full bg-white/90 ${speaking ? 'animate-pulse' : ''}`}
              style={{ height: speaking ? `${8 + ((i % 3) + 1) * 6}px` : '6px', animationDelay: `${i * 100}ms` }}
            />
          ))}
        </div>
      )}

      <div className="absolute bottom-6 left-1/2 -translate-x-1/2 flex items-center gap-2.5 bg-black/55 backdrop-blur-md px-4 py-2 rounded-full ring-1 ring-white/10 shadow-lg z-50 pointer-events-none">
        <div className={`w-2.5 h-2.5 rounded-full ${error ? 'bg-red-500' :
            isLoading ? 'bg-yellow-500 animate-pulse shadow-[0_0_8px_rgba(234,179,8,0.8)]' :
              isConnected ? 'bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.8)]' :
                'bg-gray-400'
          }`}></div>
        <span className="text-sm font-medium text-white whitespace-nowrap">
          {error ? <span className="text-red-400">{error}</span> :
            isLoading ? 'Connecting…' :
              isConnected ? 'Connected' : (statusLabel || 'Ready to connect')}
        </span>
      </div>
    </div>
  );
};

/** Build the poster src for an avatar selection (built-in name or custom URL). */
export function avatarPosterSrc(
  avatar: { kind: 'default' | 'builtin' | 'custom'; avatarName?: string; url?: string } | undefined,
): string {
  if (!avatar) return '/defaults/avatar.jpg';
  if (avatar.kind === 'builtin' && avatar.avatarName) {
    return `https://www.gstatic.com/pantheon/images/aiplatform/vertex_ai_studio/avatars/${avatar.avatarName.toLowerCase()}.png`;
  }
  if (avatar.kind === 'custom' && avatar.url) return avatar.url;
  return '/defaults/avatar.jpg';
}
