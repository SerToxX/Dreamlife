'use client';
import { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Settings, Wrench, AlertTriangle, Megaphone } from 'lucide-react';
import api from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { AdminPageHeader } from '@/components/shared/admin-page-header';
import { toast } from '@/components/ui/toaster';
import { cn } from '@/lib/utils';

export default function AjustesPage() {
  const qc = useQueryClient();
  const [mensaje, setMensaje] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['settings', 'maintenance'],
    queryFn: () => api.get('/settings/maintenance').then((r) => r.data),
  });

  // Sincroniza el textarea con lo que ya está guardado, solo una vez llega el dato
  useEffect(() => {
    if (data) setMensaje(data.mensaje ?? '');
  }, [data]);

  const { mutate: guardar, isPending } = useMutation({
    mutationFn: (activo: boolean) => api.patch('/settings/maintenance', { activo, mensaje }),
    onSuccess: (_res, activo) => {
      qc.invalidateQueries({ queryKey: ['settings', 'maintenance'] });
      toast({ title: activo ? '🔧 Modo mantenimiento activado' : '✅ Modo mantenimiento desactivado' });
    },
    onError: (e: any) => toast({ title: 'Error al guardar', description: e.response?.data?.message?.toString(), variant: 'destructive' }),
  });

  const activo = data?.activo ?? false;

  return (
    <div>
      <AdminPageHeader icon={<Settings className="w-5 h-5" />} title="Ajustes" subtitle="Configuración general del sitio" gradient="blue" />

      <Card className="mt-6">
        <CardContent className="p-5">
          <div className="flex items-start gap-3 mb-4">
            <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0', activo ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400' : 'bg-secondary text-muted-foreground')}>
              <Wrench className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold">Modo mantenimiento</h2>
              <p className="text-sm text-muted-foreground mt-0.5">
                Muestra una pantalla de "en mantenimiento" a los clientes en dreamlifeperu.com.pe. El panel admin sigue funcionando normalmente para que puedas desactivarlo.
              </p>
            </div>
          </div>

          {isLoading ? (
            <p className="text-sm text-muted-foreground">Cargando...</p>
          ) : (
            <>
              <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/50 mb-4">
                <div className="flex items-center gap-2">
                  {activo && <AlertTriangle className="w-4 h-4 text-amber-500" />}
                  <span className="text-sm font-medium">{activo ? 'La tienda está en mantenimiento' : 'La tienda está operativa'}</span>
                </div>
                <button
                  onClick={() => guardar(!activo)}
                  disabled={isPending}
                  role="switch"
                  aria-checked={activo}
                  className={cn(
                    'relative w-12 h-7 rounded-full transition-colors flex-shrink-0 disabled:opacity-50',
                    activo ? 'bg-accent' : 'bg-border'
                  )}
                >
                  <span className={cn('absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform', activo && 'translate-x-5')} />
                </button>
              </div>

              <label className="block text-sm font-medium mb-1.5">Mensaje para los clientes (opcional)</label>
              <textarea
                value={mensaje}
                onChange={(e) => setMensaje(e.target.value)}
                placeholder="Estamos trabajando para mejorar tu experiencia. Volvemos pronto."
                rows={3}
                className="flex w-full rounded-md border border-border bg-input px-3 py-2 text-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:border-foreground resize-none"
              />
              <div className="flex justify-end mt-3">
                <Button variant="gradient" disabled={isPending} onClick={() => guardar(activo)}>
                  {isPending ? 'Guardando...' : 'Guardar mensaje'}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <AnuncioBarraCard />
    </div>
  );
}

function AnuncioBarraCard() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ activo: false, texto: '', efecto: 'ninguno', ofertaId: '', fechaInicio: '', fechaFin: '' });

  const { data, isLoading } = useQuery({
    queryKey: ['settings', 'anuncio-barra', 'admin'],
    queryFn: () => api.get('/settings/anuncio-barra/admin').then((r) => r.data),
  });
  const { data: ofertas } = useQuery({
    queryKey: ['ofertas-admin'],
    queryFn: () => api.get('/marketing/ofertas/admin').then((r) => r.data),
  });

  // Igual que en la edición de producto: sincroniza el form una sola vez
  // que llega el dato guardado, sin pisar lo que el admin esté escribiendo.
  useEffect(() => {
    if (data) setForm({
      activo: data.activo,
      texto: data.texto ?? '',
      efecto: data.efecto ?? 'ninguno',
      ofertaId: data.ofertaId ? String(data.ofertaId) : '',
      fechaInicio: data.fechaInicio ? data.fechaInicio.slice(0, 10) : '',
      fechaFin: data.fechaFin ? data.fechaFin.slice(0, 10) : '',
    });
  }, [data]);

  const { mutate: guardar, isPending } = useMutation({
    mutationFn: () => api.patch('/settings/anuncio-barra', {
      activo: form.activo,
      texto: form.texto,
      efecto: form.efecto,
      ofertaId: form.ofertaId ? Number(form.ofertaId) : null,
      fechaInicio: form.ofertaId ? null : (form.fechaInicio || null),
      fechaFin: form.ofertaId ? null : (form.fechaFin || null),
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settings', 'anuncio-barra'] });
      qc.invalidateQueries({ queryKey: ['anuncio-barra'] });
      toast({ title: '✅ Barra de anuncio actualizada' });
    },
    onError: (e: any) => toast({ title: 'Error al guardar', description: e.response?.data?.message?.toString(), variant: 'destructive' }),
  });

  const tieneCampania = !!form.ofertaId;

  return (
    <Card className="mt-6">
      <CardContent className="p-5">
        <div className="flex items-start gap-3 mb-4">
          <div className={cn('w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0', form.activo ? 'bg-accent/15 text-accent' : 'bg-secondary text-muted-foreground')}>
            <Megaphone className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-bold">Barra de anuncio</h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              El mensaje que se ve arriba de todo en la tienda (ej. "Envío gratis desde S/ 199"). Puedes dejarlo fijo con fechas propias, o enlazarlo a una campaña para que se muestre solo mientras esa campaña esté vigente.
            </p>
          </div>
        </div>

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Cargando...</p>
        ) : (
          <>
            <div className="flex items-center justify-between p-3 rounded-lg bg-secondary/50 mb-4">
              <span className="text-sm font-medium">{form.activo ? 'La barra está activa' : 'La barra está desactivada'}</span>
              <button
                onClick={() => setForm((p) => ({ ...p, activo: !p.activo }))}
                role="switch"
                aria-checked={form.activo}
                className={cn('relative w-12 h-7 rounded-full transition-colors flex-shrink-0', form.activo ? 'bg-accent' : 'bg-border')}
              >
                <span className={cn('absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow transition-transform', form.activo && 'translate-x-5')} />
              </button>
            </div>

            <div className="mb-4">
              <label className="block text-sm font-medium mb-1.5">Texto</label>
              <input
                value={form.texto}
                onChange={(e) => setForm((p) => ({ ...p, texto: e.target.value }))}
                placeholder="Envío gratis desde S/ 199 · 3 cuotas con Yape / Plin"
                maxLength={255}
                className="flex w-full h-10 rounded-md border border-border bg-input px-3 text-sm transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring focus-visible:border-foreground"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
              <div>
                <label className="block text-sm font-medium mb-1.5">Efecto</label>
                <select
                  value={form.efecto}
                  onChange={(e) => setForm((p) => ({ ...p, efecto: e.target.value }))}
                  className="h-10 w-full bg-input border border-border rounded-md px-3 text-sm"
                >
                  <option value="ninguno">Ninguno</option>
                  <option value="marquee">Texto en movimiento</option>
                  <option value="parpadeo">Parpadeo</option>
                  <option value="degradado">Fondo degradado animado</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-1.5">Enlazar a campaña (opcional)</label>
                <select
                  value={form.ofertaId}
                  onChange={(e) => setForm((p) => ({ ...p, ofertaId: e.target.value }))}
                  className="h-10 w-full bg-input border border-border rounded-md px-3 text-sm"
                >
                  <option value="">Sin campaña — usar fechas propias</option>
                  {ofertas?.map((o: any) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
                </select>
              </div>
            </div>

            {tieneCampania ? (
              <p className="text-xs text-muted-foreground mb-4">
                La vigencia la decide la campaña seleccionada (sus propias fechas de inicio/fin) — no hace falta configurar fechas acá.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                <div>
                  <label className="block text-sm font-medium mb-1.5">Desde (opcional)</label>
                  <input
                    type="date"
                    value={form.fechaInicio}
                    onChange={(e) => setForm((p) => ({ ...p, fechaInicio: e.target.value }))}
                    className="h-10 w-full bg-input border border-border rounded-md px-3 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">Hasta (opcional)</label>
                  <input
                    type="date"
                    value={form.fechaFin}
                    onChange={(e) => setForm((p) => ({ ...p, fechaFin: e.target.value }))}
                    className="h-10 w-full bg-input border border-border rounded-md px-3 text-sm"
                  />
                </div>
                <p className="text-xs text-muted-foreground sm:col-span-2">Si no eliges fechas, la barra se muestra siempre mientras esté activada.</p>
              </div>
            )}

            <div className="flex justify-end">
              <Button variant="gradient" disabled={isPending || !form.texto.trim()} onClick={() => guardar()}>
                {isPending ? 'Guardando...' : 'Guardar barra de anuncio'}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
