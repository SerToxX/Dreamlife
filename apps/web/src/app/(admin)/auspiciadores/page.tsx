'use client';
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Edit, Trash2, HeartHandshake, Link as LinkIcon } from 'lucide-react';
import api from '@/lib/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ImageUploadInput } from '@/components/features/products/image-upload-input';
import { toast } from '@/components/ui/toaster';
import { AdminPageHeader } from '@/components/shared/admin-page-header';

const FORM_INICIAL = { nombre: '', logoUrl: '', url: '', orden: '0', activo: true };

export default function AuspiciadoresAdminPage() {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<any>(null);
  const [form, setForm] = useState(FORM_INICIAL);

  const { data, isLoading } = useQuery({
    queryKey: ['auspiciadores-admin'],
    queryFn: () => api.get('/sponsors/admin').then((r) => r.data),
  });

  const openNew = () => { setEditing(null); setForm(FORM_INICIAL); };
  const openEdit = (s: any) => {
    setEditing(s);
    setForm({ nombre: s.nombre, logoUrl: s.logoUrl, url: s.url ?? '', orden: String(s.orden ?? 0), activo: s.activo });
  };

  const payload = () => ({
    nombre: form.nombre.trim(),
    logoUrl: form.logoUrl.trim(),
    url: form.url.trim() || undefined,
    orden: Number(form.orden) || 0,
    activo: form.activo,
  });

  const { mutate: save, isPending } = useMutation({
    mutationFn: () => editing
      ? api.put(`/sponsors/${editing.id}`, payload())
      : api.post('/sponsors', payload()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['auspiciadores-admin'] });
      qc.invalidateQueries({ queryKey: ['sponsors-pub'] });
      toast({ title: editing ? '✅ Auspiciador actualizado' : '✅ Auspiciador creado' });
      openNew();
    },
    onError: (e: any) => toast({ title: 'Error', description: e.response?.data?.message?.toString(), variant: 'destructive' }),
  });

  const { mutate: del } = useMutation({
    mutationFn: (id: number) => api.delete(`/sponsors/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['auspiciadores-admin'] });
      qc.invalidateQueries({ queryKey: ['sponsors-pub'] });
      toast({ title: '🗑️ Eliminado' });
    },
    onError: (e: any) => toast({ title: 'Error', description: e.response?.data?.message?.toString(), variant: 'destructive' }),
  });

  return (
    <div>
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <AdminPageHeader icon={<HeartHandshake className="w-5 h-5" />} title="Auspiciadores" subtitle={`${data?.length ?? 0} marcas configuradas · se muestran en el carrusel de la home`} gradient="blue" />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        {/* Form */}
        <Card className="lg:order-2"><CardContent className="p-5 sticky top-20">
          <p className="font-bold mb-4 flex items-center gap-2">
            {editing ? <><Edit className="w-4 h-4" />Editar auspiciador</> : <><Plus className="w-4 h-4" />Nuevo auspiciador</>}
          </p>
          <div className="flex flex-col gap-3">
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Nombre *</label>
              <Input placeholder="Ej: Crunchyroll" value={form.nombre} onChange={(e) => setForm((p) => ({ ...p, nombre: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Logo *</label>
              <ImageUploadInput value={form.logoUrl} onChange={(url) => setForm((p) => ({ ...p, logoUrl: url }))} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Enlace (opcional)</label>
              <Input placeholder="https://..." value={form.url} onChange={(e) => setForm((p) => ({ ...p, url: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Orden</label>
              <Input type="number" step="1" value={form.orden} onChange={(e) => setForm((p) => ({ ...p, orden: e.target.value }))} />
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.activo} onChange={(e) => setForm((p) => ({ ...p, activo: e.target.checked }))} />
              <span className="text-sm">Activo (visible en la home)</span>
            </label>
            <Button className="gap-2" disabled={!form.nombre.trim() || !form.logoUrl.trim() || isPending} onClick={() => save()}>
              {editing ? <><Edit className="w-4 h-4" />Guardar cambios</> : <><Plus className="w-4 h-4" />Crear auspiciador</>}
            </Button>
            {editing && <Button variant="outline" onClick={openNew}>Cancelar edición</Button>}
          </div>
        </CardContent></Card>

        {/* Lista */}
        <div className="lg:col-span-2 lg:order-1">
          {isLoading ? <div className="h-40 skeleton rounded-lg" /> : (
            !data || data.length === 0 ? (
              <p className="text-sm text-muted-foreground px-1 py-2">Todavía no hay auspiciadores registrados</p>
            ) : (
              <div className="flex flex-col gap-2">
                {data.map((s: any) => (
                  <Card key={s.id} className={!s.activo ? 'opacity-60' : ''}>
                    <CardContent className="p-4 flex items-center gap-3">
                      <div className="w-14 h-14 rounded-md bg-secondary flex-shrink-0 overflow-hidden flex items-center justify-center border border-border">
                        <img src={s.logoUrl} alt={s.nombre} className="max-w-full max-h-full object-contain" onError={(e) => (e.currentTarget.style.display = 'none')} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="font-medium">{s.nombre}</p>
                        {s.url && <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1 line-clamp-1"><LinkIcon className="w-3 h-3" />{s.url}</a>}
                      </div>
                      {s.activo ? <span className="text-xs px-2 py-0.5 bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300 rounded-full whitespace-nowrap">Activo</span>
                      : <span className="text-xs px-2 py-0.5 bg-secondary text-muted-foreground rounded-full whitespace-nowrap">Inactivo</span>}
                      <button onClick={() => openEdit(s)} className="p-1.5 hover:bg-secondary rounded-md" title="Editar"><Edit className="w-4 h-4" /></button>
                      <button onClick={() => { if (confirm(`¿Eliminar "${s.nombre}"?`)) del(s.id); }} className="p-1.5 hover:bg-secondary rounded-md text-accent" title="Eliminar"><Trash2 className="w-4 h-4" /></button>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
