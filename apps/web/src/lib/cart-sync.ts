import api from './api';
import type { CartItem } from '@/stores/cart.store';

// Carrito tal como lo devuelve GET /cart (CartService.getOrCreate), ya
// enriquecido con el detalle de producto/variante/stock de cada línea.
interface ServerCarritoDetalle {
  id: number;
  itemId: number;
  cantidad: number;
  item: {
    id: number;
    codigoSku: string;
    producto: { nombre: string; precioBase: number | string; imagenes?: { url: string }[] };
    variante?: { tamano?: string; precioExtra?: number | string } | null;
    diseno?: { nombre?: string } | null;
    stocks?: { cantidad: number; reservado: number }[];
  };
}

interface ServerCarrito {
  id: number;
  detalles: ServerCarritoDetalle[];
}

function stockDisponible(detalle: ServerCarritoDetalle) {
  return (detalle.item.stocks ?? []).reduce((a, s) => a + (s.cantidad - s.reservado), 0);
}

// Sin datos de ofertas vigentes en GET /cart (no las trae), este es el mismo
// cálculo "sin descuento" que ya usa CartService.enrichCart en el backend —
// se prefiere mantener el precio ya conocido localmente (visto en el
// catálogo, con su descuento si corresponde) para los items que ya estaban
// en el carrito antes de sincronizar.
function precioBase(detalle: ServerCarritoDetalle) {
  return Number(detalle.item.producto.precioBase) + Number(detalle.item.variante?.precioExtra || 0);
}

// Convierte una línea del carrito del backend al shape que ya usa toda la UI
// (CartItem). Si `previo` tiene el mismo producto, se conserva su precio
// (puede reflejar una oferta vigente que el backend no calcula todavía).
function detalleToCartItem(detalle: ServerCarritoDetalle, previo?: CartItem): CartItem {
  return {
    id: detalle.item.id,
    sku: detalle.item.codigoSku,
    nombre: detalle.item.producto.nombre,
    precio: previo?.precio ?? precioBase(detalle),
    imagen: previo?.imagen ?? detalle.item.producto.imagenes?.[0]?.url,
    variante: previo?.variante ?? detalle.item.variante?.tamano,
    diseno: previo?.diseno ?? detalle.item.diseno?.nombre,
    qty: detalle.cantidad,
    stock: stockDisponible(detalle),
    carritoDetalleId: detalle.id,
  };
}

export function serverCartToItems(carrito: ServerCarrito, localItems: CartItem[]): CartItem[] {
  const porId = new Map(localItems.map((i) => [i.id, i]));
  return carrito.detalles.map((d) => detalleToCartItem(d, porId.get(d.itemId)));
}

export async function fetchServerCart(): Promise<ServerCarrito> {
  const { data } = await api.get('/cart');
  return data;
}

// Sube cada item local al carrito del backend, uno por uno (nunca en
// paralelo: todas las llamadas pegan al mismo carritoId y se pisarían).
// Un item sin stock real no frena a los demás — se reporta aparte.
export async function pushLocalCartToServer(
  carritoId: number,
  items: CartItem[],
): Promise<{ rechazados: { nombre: string; motivo: string }[] }> {
  const rechazados: { nombre: string; motivo: string }[] = [];
  for (const item of items) {
    try {
      await api.post('/cart/items', { carritoId, itemId: item.id, cantidad: item.qty });
    } catch (e: any) {
      rechazados.push({ nombre: item.nombre, motivo: e.response?.data?.message?.toString() ?? 'No se pudo agregar' });
    }
  }
  return { rechazados };
}
