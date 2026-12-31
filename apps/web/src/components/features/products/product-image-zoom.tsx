'use client';
import { useEffect, useRef, useState } from 'react';
import { X, ZoomIn } from 'lucide-react';

interface Props {
  src?: string;
  alt: string;
  children?: React.ReactNode;
}

// Foto principal del producto con dos comportamientos de zoom distintos
// según el dispositivo (no tiene sentido un lightbox de "pellizcar" en una
// PC con mouse, ni un hover de lupa en un celular sin cursor):
//  - PC/laptop (mouse real, hover disponible): lupa que sigue el cursor.
//  - Celular/tablet (touch): tocar abre un lightbox a pantalla completa
//    donde se hace zoom pellizcando con dos dedos.
export function ProductImageZoom({ src, alt, children }: Props) {
  const [canHover, setCanHover] = useState(false);
  const [zoomActive, setZoomActive] = useState(false);
  const [origin, setOrigin] = useState('50% 50%');
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mq = window.matchMedia('(hover: hover) and (pointer: fine)');
    setCanHover(mq.matches);
  }, []);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    setOrigin(`${x}% ${y}%`);
  };

  return (
    <>
      <div
        ref={containerRef}
        className={`aspect-square bg-secondary rounded-lg overflow-hidden relative ${canHover ? 'cursor-zoom-in' : ''}`}
        onMouseEnter={() => canHover && setZoomActive(true)}
        onMouseMove={canHover ? handleMouseMove : undefined}
        onMouseLeave={() => setZoomActive(false)}
        onClick={() => { if (!canHover && src) setLightboxOpen(true); }}
      >
        {src ? (
          <img
            src={src}
            alt={alt}
            className="w-full h-full object-cover transition-transform duration-200 ease-out"
            style={zoomActive ? { transform: 'scale(2)', transformOrigin: origin } : undefined}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-6xl">🎌</div>
        )}
        {!canHover && src && (
          <span className="absolute bottom-2 right-2 bg-background/80 border border-border rounded-full p-1.5 pointer-events-none">
            <ZoomIn className="w-4 h-4" />
          </span>
        )}
        {children}
      </div>

      {lightboxOpen && src && <PinchZoomLightbox src={src} alt={alt} onClose={() => setLightboxOpen(false)} />}
    </>
  );
}

function PinchZoomLightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const [scale, setScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const pinch = useRef<{ startDist: number; startScale: number } | null>(null);
  const pan = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const distance = (touches: React.TouchList) =>
    Math.hypot(touches[0].clientX - touches[1].clientX, touches[0].clientY - touches[1].clientY);

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      pinch.current = { startDist: distance(e.touches), startScale: scale };
      pan.current = null;
    } else if (e.touches.length === 1 && scale > 1) {
      pan.current = { startX: e.touches[0].clientX, startY: e.touches[0].clientY, origX: pos.x, origY: pos.y };
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinch.current) {
      e.preventDefault();
      const ratio = distance(e.touches) / pinch.current.startDist;
      setScale(Math.min(4, Math.max(1, pinch.current.startScale * ratio)));
    } else if (e.touches.length === 1 && pan.current) {
      e.preventDefault();
      const dx = e.touches[0].clientX - pan.current.startX;
      const dy = e.touches[0].clientY - pan.current.startY;
      setPos({ x: pan.current.origX + dx, y: pan.current.origY + dy });
    }
  };

  const onTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length === 0) {
      pinch.current = null;
      pan.current = null;
      if (scale <= 1.02) { setScale(1); setPos({ x: 0, y: 0 }); }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center"
      onClick={(e) => { if (e.target === e.currentTarget && scale <= 1) onClose(); }}
    >
      <button
        onClick={onClose}
        aria-label="Cerrar"
        className="absolute top-4 right-4 z-10 w-10 h-10 flex items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
      >
        <X className="w-5 h-5" />
      </button>
      <div
        className="w-full h-full flex items-center justify-center overflow-hidden touch-none"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          className="max-w-full max-h-full select-none"
          style={{
            transform: `translate(${pos.x}px, ${pos.y}px) scale(${scale})`,
            transition: pinch.current || pan.current ? 'none' : 'transform 0.15s ease-out',
          }}
        />
      </div>
    </div>
  );
}
