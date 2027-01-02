'use client';
import { useRef, useState } from 'react';
import { Image as ImageIcon, Loader2 } from 'lucide-react';
import api from '@/lib/api';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toaster';

interface Props {
  value: string;
  onChange: (url: string) => void;
  className?: string;
}

// Reemplaza el viejo <Input placeholder="https://..."> — sube el archivo al
// backend (que lo convierte a .webp) y usa la URL que devuelve exactamente
// igual que si el admin la hubiera pegado a mano. `value`/`onChange` siguen
// siendo un string URL plano, así que las páginas que lo usan no cambian en
// nada más que este bloque.
export function ImageUploadInput({ value, onChange, className }: Props) {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (file: File) => {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const { data } = await api.post('/products/upload-image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onChange(data.url);
    } catch (e: any) {
      toast({ title: 'No se pudo subir la imagen', description: e.response?.data?.message?.toString() ?? 'Intenta de nuevo', variant: 'destructive' });
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className={className ?? 'flex items-center gap-4'}>
      <div className="w-20 h-20 rounded-lg bg-secondary flex-shrink-0 overflow-hidden flex items-center justify-center border border-border">
        {uploading ? (
          <Loader2 className="w-5 h-5 text-muted-foreground animate-spin" />
        ) : value ? (
          <img src={value} alt="" className="w-full h-full object-cover" onError={(e) => (e.currentTarget.style.display = 'none')} />
        ) : (
          <ImageIcon className="w-5 h-5 text-muted-foreground" />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => inputRef.current?.click()}>
            {uploading ? 'Subiendo...' : value ? 'Cambiar imagen' : 'Subir imagen'}
          </Button>
          {value && !uploading && (
            <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => onChange('')}>
              Quitar
            </Button>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">JPG, PNG, WEBP o GIF · máx. 200MB · se convierte a .webp</p>
      </div>
    </div>
  );
}
