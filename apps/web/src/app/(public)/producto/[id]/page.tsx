'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ShoppingCart, ArrowLeft, Loader2, Sparkles, Truck, Shield, Tag, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '@/lib/api';
import { useCart } from '@/hooks/use-cart';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatPrice, getPrecioConDescuento } from '@/lib/utils';
import { getColorSwatch } from '@/lib/colors';
import { renderDescription } from '@/lib/format-description';
import { toast } from '@/components/ui/toaster';
import { ProductSlider } from '@/components/features/products/product-slider';
import { ProductImageZoom } from '@/components/features/products/product-image-zoom';

export default function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { addItem } = useCart();
  const [selected, setSelected] = useState<number | null>(null);
  const [qty, setQty] = useState(1);
  const [descExpanded, setDescExpanded] = useState(false);
  const [descOverflows, setDescOverflows] = useState(false);
  const descRef = useRef<HTMLDivElement>(null);
  const [activeImg, setActiveImg] = useState(0);
  const thumbsRef = useRef<HTMLDivElement>(null);
  const scrollThumbs = (dir: 1 | -1) => thumbsRef.current?.scrollBy({ left: dir * 180, behavior: 'smooth' });

  const { data: prod, isLoading } = useQuery({
    queryKey: ['prod', id],
    queryFn: () => api.get(`/products/${id}`).then((r) => r.data),
  });

  useEffect(() => { setActiveImg(0); }, [id, selected]);
  useEffect(() => { setQty(1); }, [selected, id]);

  // El "Ver más" solo debe aparecer si el texto realmente se corta con el
  // recorte colapsado — contar caracteres no sirve acá porque con viñetas
  // cada ítem ocupa su propia línea completa (gasta mucho más alto por
  // carácter que un párrafo corrido), así que un texto "corto" en
  // caracteres puede igual desbordar el alto fijo del colapso.
  // `scrollHeight` siempre refleja el alto natural del contenido sin
  // recortar (el `max-h-28` de abajo solo afecta qué tanto se ve, nunca el
  // alto "real" que mide el propio navegador), así que no hace falta
  // depender de si está expandido o no para esta medición.
  const COLAPSADO_PX = 112; // debe coincidir con max-h-28 (7rem)
  useEffect(() => {
    const el = descRef.current;
    if (!el) { setDescOverflows(false); return; }
    setDescOverflows(el.scrollHeight > COLAPSADO_PX + 1);
  }, [prod?.descripcion]);

  const { data: poolProductos } = useQuery({
    queryKey: ['prod-recomendados-pool'],
    queryFn: () => api.get('/products', { params: { limit: 40 } }).then((r) => r.data),
    staleTime: 60_000,
  });

  const recomendados = useMemo(() => {
    const pool = (poolProductos?.data ?? []).filter((p: any) => p.id !== prod?.id);
    const shuffled = [...pool].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, 10);
  }, [poolProductos, prod?.id]);

  if (isLoading) return <div className="container mx-auto py-24 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  if (!prod) return <div className="container mx-auto py-24 text-center"><p className="text-muted-foreground">Producto no encontrado</p></div>;

  const currentItem = selected !== null ? prod.items?.[selected] : prod.items?.[0];
  const stock = currentItem?.stocks?.reduce((a: number, s: any) => a + (s.cantidad - s.reservado), 0) ?? 0;
  // Si la variante seleccionada tiene su propia galería (ej. una foto por
  // color), se muestra esa — si no, se cae de vuelta a las fotos genéricas
  // del producto.
  const imagenes = currentItem?.imagenes?.length ? currentItem.imagenes : (prod.imagenes ?? []);
  const imagen = imagenes[activeImg]?.url ?? imagenes[0]?.url;
  const { precioFinal, precioOriginal, oferta } = getPrecioConDescuento(prod.precioBase, currentItem?.ofertaItems);

  const handleAdd = () => {
    if (!currentItem || stock <= 0) { toast({ title: 'Sin stock disponible', variant: 'destructive' }); return; }
    addItem({ id: currentItem.id, sku: currentItem.codigoSku, nombre: prod.nombre, precio: precioFinal, imagen, variante: currentItem.variante?.tamano, qty: Math.min(qty, stock), stock });
    toast({ title: 'Agregado al carrito', description: prod.nombre });
  };

  return (
    <div className="container mx-auto px-4 py-8">
      <Link href="/catalogo" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-6"><ArrowLeft className="w-4 h-4" />Catálogo</Link>

      <div className="grid lg:grid-cols-2 gap-8 lg:gap-12">
        <div>
          <ProductImageZoom src={imagen} alt={prod.nombre}>
            {oferta && (
              <span className="absolute top-3 right-3 bg-accent-2 text-white text-xs font-bold px-2.5 py-1.5 rounded flex items-center gap-1">
                <Tag className="w-3 h-3" />{oferta.nombre}
              </span>
            )}
          </ProductImageZoom>

          {imagenes.length > 1 && (
            <div className="relative mt-3">
              {/* Flechas visibles de entrada en desktop (con mouse) — en touch
                  alcanza con deslizar, así que no ocupan espacio ahí. */}
              <button
                onClick={() => scrollThumbs(-1)}
                aria-label="Ver miniaturas anteriores"
                className="hidden sm:flex absolute left-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 items-center justify-center rounded-full bg-background border border-border shadow hover:bg-secondary"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div ref={thumbsRef} className="flex gap-2 overflow-x-auto scrollbar-hide scroll-smooth sm:px-9">
                {imagenes.map((img: any, idx: number) => (
                  <button
                    key={img.id ?? idx}
                    onClick={() => setActiveImg(idx)}
                    aria-label={`Ver imagen ${idx + 1}`}
                    className={`flex-shrink-0 w-16 h-16 sm:w-20 sm:h-20 rounded-md overflow-hidden border-2 transition-colors ${
                      activeImg === idx ? 'border-foreground' : 'border-transparent hover:border-muted-foreground'
                    }`}
                  >
                    <img src={img.url} alt={`${prod.nombre} ${idx + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
              <button
                onClick={() => scrollThumbs(1)}
                aria-label="Ver más miniaturas"
                className="hidden sm:flex absolute right-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 items-center justify-center rounded-full bg-background border border-border shadow hover:bg-secondary"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="min-w-0">
          {prod.categoria && <p className="text-xs uppercase tracking-widest text-muted-foreground mb-2">{prod.categoria.nombre}</p>}
          <h1 className="text-3xl md:text-4xl font-bold mb-3 text-balance break-words">{prod.nombre}</h1>
          {currentItem?.codigoSku && <p className="text-xs font-mono text-muted-foreground mb-3">SKU: {currentItem.codigoSku}</p>}
          <div className="flex items-center gap-3 mb-5">
            {oferta && <span className="text-lg text-muted-foreground line-through">{formatPrice(precioOriginal)}</span>}
            <p className={`text-3xl font-bold ${oferta ? 'text-accent-2' : ''}`}>{formatPrice(precioFinal)}</p>
            {oferta && (
              <span className="bg-accent-2/15 text-accent-2 text-xs font-bold px-2 py-1 rounded">
                {oferta.tipoDescuento === 'PORCENTAJE' ? `-${oferta.valor}%` : `-${formatPrice(oferta.valor)}`}
              </span>
            )}
          </div>

          {prod.items?.length > 1 && (
            <div className="mb-5">
              <p className="text-sm font-medium mb-2">Variantes</p>
              <div className="flex flex-wrap gap-2">
                {prod.items.map((it: any, idx: number) => {
                  const label = it.variante?.tamano ?? it.codigoSku;
                  const swatch = getColorSwatch(it.variante?.tamano);
                  const isActive = (selected ?? 0) === idx;
                  if (swatch) {
                    return (
                      <button
                        key={it.id}
                        onClick={() => setSelected(idx)}
                        title={label}
                        aria-label={label}
                        className={`w-9 h-9 rounded-md border-2 transition-shadow ${isActive ? 'border-foreground shadow-[0_0_0_2px] shadow-background ring-2 ring-foreground' : 'border-border hover:border-muted-foreground'}`}
                        style={{ backgroundColor: swatch }}
                      />
                    );
                  }
                  return (
                    <button key={it.id} onClick={() => setSelected(idx)} className={`px-3 py-1.5 rounded-md border text-sm ${isActive ? 'border-foreground bg-secondary' : 'border-border hover:border-muted-foreground'}`}>
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mb-5">
            <p className="text-sm font-medium mb-2">Cantidad</p>
            <div className="flex items-center gap-1 w-fit border border-border rounded-md">
              <button onClick={() => setQty(Math.max(1, qty - 1))} className="w-9 h-9 hover:bg-secondary">-</button>
              <span className="w-12 text-center">{qty}</span>
              <button onClick={() => setQty(Math.min(stock, qty + 1))} disabled={qty >= stock} className="w-9 h-9 hover:bg-secondary disabled:opacity-40 disabled:cursor-not-allowed">+</button>
            </div>
            <p className="text-xs text-muted-foreground mt-1">{stock > 0 ? `${stock} disponibles` : 'Sin stock'}</p>
          </div>

          <div className="mb-6">
            <Button variant="gradient" size="lg" className="w-full gap-2 h-12 text-base" onClick={handleAdd} disabled={stock === 0}><ShoppingCart className="w-5 h-5" />{stock === 0 ? 'Sin stock' : 'Agregar al carrito'}</Button>
          </div>

          {prod.descripcion && (
            <div className="mb-6">
              <div ref={descRef} className={`text-muted-foreground leading-relaxed break-words overflow-hidden ${descExpanded ? '' : 'max-h-28'}`}>
                {renderDescription(prod.descripcion)}
              </div>
              {descOverflows && (
                <button
                  onClick={() => setDescExpanded((v) => !v)}
                  className="text-sm font-medium text-foreground hover:underline mt-1"
                >
                  {descExpanded ? 'Ver menos' : 'Ver más'}
                </button>
              )}
            </div>
          )}

          <Card className="bg-secondary border-border">
            <CardContent className="p-4 space-y-2 text-sm">
              <div className="flex items-center gap-2"><Truck className="w-4 h-4 text-muted-foreground" /><span>Envío en 2-5 días</span></div>
              <div className="flex items-center gap-2"><Shield className="w-4 h-4 text-muted-foreground" /><span>Garantía de calidad</span></div>
              <div className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-muted-foreground" /><span>Producto oficial</span></div>
            </CardContent>
          </Card>
        </div>
      </div>

      <ProductSlider title="Productos recomendados" products={recomendados} />
    </div>
  );
}
