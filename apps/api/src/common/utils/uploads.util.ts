// Mismo patrón que BACKUP_DIR (backup.service.ts): coincide con el volumen
// Docker `api_uploads` ya montado en /app/uploads (ver docker-compose.yml).
// Compartida entre main.ts (servido estático) y ProductsService (subida),
// para que nunca queden desincronizados.
export const UPLOADS_DIR = process.env.UPLOADS_DIR || '/app/uploads';

// Base pública para armar URLs absolutas devueltas al frontend — mismo
// criterio que MercadoPagoService.baseUrl (FRONTEND_URL con fallback local).
export function apiPublicBaseUrl(): string {
  const configured = process.env.API_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  return `http://localhost:${process.env.PORT || 3001}`;
}
