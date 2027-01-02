'use client';
import { useEffect, useState } from 'react';

interface Sponsor { id: number; nombre: string; logoUrl: string; url?: string | null; }

// Carrusel de marcas aliadas: scroll horizontal infinito (se duplica la
// lista para que el loop sea continuo, sin salto al reiniciar) + un
// "spotlight" que recorre los logos de a uno, como la aguja de un reloj,
// además del brillo normal al pasar el cursor.
export function SponsorsCarousel({ sponsors }: { sponsors: Sponsor[] }) {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    if (sponsors.length === 0) return;
    const interval = setInterval(() => {
      setActiveIndex((i) => (i + 1) % sponsors.length);
    }, 1400);
    return () => clearInterval(interval);
  }, [sponsors.length]);

  if (sponsors.length === 0) return null;

  const track = [...sponsors, ...sponsors];

  return (
    <div className="overflow-hidden">
      <div className="flex w-max gap-10 sm:gap-14 sponsors-track">
        {track.map((s, idx) => {
          const isSpotlight = idx % sponsors.length === activeIndex;
          const inner = (
            <div
              className={`flex items-center justify-center h-14 sm:h-16 w-28 sm:w-36 transition-all duration-500 hover:opacity-100 hover:grayscale-0 ${
                isSpotlight ? 'opacity-100 grayscale-0' : 'opacity-50 grayscale'
              }`}
            >
              <img src={s.logoUrl} alt={s.nombre} title={s.nombre} className="max-h-full w-auto object-contain" loading="lazy" />
            </div>
          );
          return s.url ? (
            <a key={`${s.id}-${idx}`} href={s.url} target="_blank" rel="noopener noreferrer">{inner}</a>
          ) : (
            <div key={`${s.id}-${idx}`}>{inner}</div>
          );
        })}
      </div>
    </div>
  );
}
