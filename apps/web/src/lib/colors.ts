// Mapa de nombres de color (tal cual los escribe el admin en "Variante",
// ej. "Negro", "Rojo") a un hex real — permite pintar un cuadradito de
// color en vez de un botón de texto cuando la variante es un color
// reconocible. Si el nombre no matchea nada (una talla, "Edición limitada",
// etc.) se devuelve null y el caller cae de vuelta al botón de texto.
const COLOR_MAP: Record<string, string> = {
  negro: '#18181b',
  blanco: '#f4f4f5',
  rojo: '#dc2626',
  azul: '#2563eb',
  'azul marino': '#1e3a8a',
  celeste: '#38bdf8',
  verde: '#16a34a',
  'verde oliva': '#65a30d',
  amarillo: '#eab308',
  naranja: '#f97316',
  morado: '#9333ea',
  violeta: '#9333ea',
  lila: '#c4b5fd',
  rosado: '#ec4899',
  rosa: '#ec4899',
  fucsia: '#d946ef',
  gris: '#6b7280',
  plomo: '#6b7280',
  plata: '#a1a1aa',
  plateado: '#a1a1aa',
  dorado: '#ca8a04',
  oro: '#ca8a04',
  marron: '#78350f',
  cafe: '#78350f',
  beige: '#d6c7a1',
  turquesa: '#14b8a6',
  vino: '#7f1d1d',
};

function normalizar(nombre: string): string {
  return nombre
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

export function getColorSwatch(nombre?: string | null): string | null {
  if (!nombre) return null;
  return COLOR_MAP[normalizar(nombre)] ?? null;
}
