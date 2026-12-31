'use client';
import { useCartStore, type CartItem } from '@/stores/cart.store';
import { useAuthStore } from '@/stores/auth.store';
import api from '@/lib/api';
import { fetchServerCart } from '@/lib/cart-sync';
import { toast } from '@/components/ui/toaster';

// Si está logueado pero todavía no se sincronizó ningún carritoId en esta
// sesión del navegador (ej. ya estaba logueado de antes, por la cookie
// persistida, y recién ahora toca el carrito por primera vez — el merge de
// auth.store.ts solo corre en el momento del login/verify2FA), se
// obtiene/crea acá mismo antes de la primera mutación.
async function ensureCarritoId(): Promise<number | null> {
  if (!useAuthStore.getState().isAuthenticated) return null;
  const existing = useCartStore.getState().carritoId;
  if (existing) return existing;
  try {
    const carrito = await fetchServerCart();
    useCartStore.getState().setCarritoId(carrito.id);
    return carrito.id;
  } catch {
    return null;
  }
}

function mensajeError(e: any, fallback: string) {
  return e?.response?.data?.message?.toString() ?? fallback;
}

/**
 * Envoltorio de useCartStore con la misma firma (items/count/total/addItem/
 * updateQty/removeItem/clear). Sin sesión iniciada se comporta exactamente
 * igual que useCartStore hoy (todo local). Con sesión iniciada, además
 * sincroniza cada cambio contra /cart — si el backend lo rechaza (ej. stock
 * insuficiente de verdad), revierte el cambio local y avisa por qué.
 */
export function useCart() {
  const items = useCartStore((s) => s.items);
  const count = useCartStore((s) => s.count());
  const total = useCartStore((s) => s.total());

  const addItem = async (item: CartItem) => {
    const snapshot = useCartStore.getState().items;
    useCartStore.getState().addItem(item);

    const carritoId = await ensureCarritoId();
    if (!carritoId) return;

    try {
      const { data } = await api.post('/cart/items', { carritoId, itemId: item.id, cantidad: item.qty });
      const actuales = useCartStore.getState().items;
      useCartStore.getState().setItems(
        actuales.map((i) => (i.id === item.id ? { ...i, carritoDetalleId: data.id, qty: data.cantidad } : i)),
      );
    } catch (e: any) {
      useCartStore.getState().setItems(snapshot);
      toast({ title: 'No se pudo agregar al carrito', description: mensajeError(e, 'Intenta de nuevo'), variant: 'destructive' });
    }
  };

  const updateQty = async (id: number, qty: number) => {
    const snapshot = useCartStore.getState().items;
    const target = snapshot.find((i) => i.id === id);
    useCartStore.getState().updateQty(id, qty);

    const carritoId = await ensureCarritoId();
    if (!carritoId || !target?.carritoDetalleId) return;

    try {
      if (qty <= 0) {
        await api.delete(`/cart/items/${target.carritoDetalleId}`, { params: { carritoId } });
      } else {
        await api.put(`/cart/items/${target.carritoDetalleId}`, { cantidad: qty, carritoId });
      }
    } catch (e: any) {
      useCartStore.getState().setItems(snapshot);
      toast({ title: 'No se pudo actualizar la cantidad', description: mensajeError(e, 'Intenta de nuevo'), variant: 'destructive' });
    }
  };

  const removeItem = async (id: number) => {
    const snapshot = useCartStore.getState().items;
    const target = snapshot.find((i) => i.id === id);
    useCartStore.getState().removeItem(id);

    const carritoId = await ensureCarritoId();
    if (!carritoId || !target?.carritoDetalleId) return;

    try {
      await api.delete(`/cart/items/${target.carritoDetalleId}`, { params: { carritoId } });
    } catch (e: any) {
      useCartStore.getState().setItems(snapshot);
      toast({ title: 'No se pudo quitar el producto', description: mensajeError(e, 'Intenta de nuevo'), variant: 'destructive' });
    }
  };

  // Solo se usa tras una compra confirmada (ver checkout/page.tsx y
  // checkout/resultado/page.tsx) — si la llamada al backend falla, no tiene
  // sentido revertir el vaciado visual (el pedido ya se hizo igual), así que
  // acá no hay rollback: en el peor caso queda una fila vieja en el carrito
  // del backend que se sobrescribe sola la próxima vez que se agregue algo.
  const clear = async () => {
    const carritoId = useCartStore.getState().carritoId;
    useCartStore.getState().clear();
    if (!carritoId || !useAuthStore.getState().isAuthenticated) return;
    try {
      await api.delete(`/cart/${carritoId}/clear`);
    } catch {
      // ver comentario arriba
    }
  };

  return { items, count, total, addItem, updateQty, removeItem, clear };
}
