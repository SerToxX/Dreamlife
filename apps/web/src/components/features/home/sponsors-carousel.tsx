'use client';
import { useEffect, useMemo, useState } from 'react';

interface Sponsor { id: number; nombre: string; logoUrl: string; url?: string | null; }

// El carrusel es full-bleed (a todo el ancho de pantalla), así que con pocos
// auspiciadores la tira duplicada podía quedarse corta en monitores anchos
// (se veía un espacio vacío a la derecha y un salto al reiniciar el loop).
// Por eso cada "mitad" se repite las veces necesarias para llegar a este
// mínimo de logos, sin importar cuántos haya configurados.
const MIN_ITEMS_PER_HALF = 24;

export function SponsorsCarousel({ sponsors }: { sponsors: Sponsor[] }) {
  // Se arma una "mitad" con el set completo repetido N veces, y el track final
  // son dos mitades idénticas seguidas — así translateX(-50%) siempre cae
  // justo al inicio de la segunda mitad, sin importar cuántas copias tenga.
  const track = useMemo(() => {
    if (sponsors.length === 0) return [];
    const repeats = Math.max(1, Math.ceil(MIN_ITEMS_PER_HALF / sponsors.length));
    const half = Array.from({ length: repeats }).flatMap(() => sponsors);
    return [...half, ...half];
  }, [sponsors]);

  // Spotlight por posición absoluta en la tira (no por auspiciador): así se
  // ilumina siempre un único logo a la vez, nunca todas sus copias repetidas.
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (track.length === 0) return;
    const interval = setInterval(() => {
      setActiveIdx((i) => (i + 1) % track.length);
    }, 1400);
    return () => clearInterval(interval);
  }, [track.length]);

  if (sponsors.length === 0) return null;

  return (
    <div className="overflow-hidden">
      <div className="flex w-max gap-10 sm:gap-14 sponsors-track">
        {track.map((s, idx) => {
          const isSpotlight = idx === activeIdx;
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
