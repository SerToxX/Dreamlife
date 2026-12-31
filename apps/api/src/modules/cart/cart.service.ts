import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class CartService {
  constructor(private prisma: PrismaService) {}

  findById(id: number) {
    return this.prisma.carrito.findUnique({ where: { id } });
  }

  // Obtener o crear carrito activo
  async getOrCreate(clienteId?: number, sessionId?: string) {
    if (!clienteId && !sessionId) throw new BadRequestException('Se requiere clienteId o sessionId');

    const where = clienteId ? { clienteId } : { sessionId };
    let carrito = await this.prisma.carrito.findFirst({
      where,
      include: {
        detalles: {
          include: {
            item: {
              include: {
                producto: true,
                variante: true,
                diseno: true,
                imagenes: { take: 1 },
                stocks: true,
              },
            },
          },
        },
      },
    });

    if (!carrito) {
      carrito = await this.prisma.carrito.create({
        data: clienteId ? { clienteId } : { sessionId },
        include: { detalles: { include: { item: { include: { producto: true, variante: true, diseno: true, imagenes: { take: 1 }, stocks: true } } } } },
      });
    }

    return this.enrichCart(carrito);
  }

  // De las ubicaciones con stock de un item, elige a cuál "cargarle" la
  // reserva del carrito — misma prioridad que InventoryService.decrementForSale
  // (online primero, luego la de mayor stock), para que lo reservado acá
  // corresponda a la ubicación de la que realmente saldría al confirmar la compra.
  private pickReservationStock<T extends { cantidad: number; reservado: number; ubicacion?: { tipo: string } }>(
    stocks: T[],
  ): T | null {
    if (!stocks.length) return null;
    return [...stocks].sort((a, b) => {
      const aOnline = a.ubicacion?.tipo === 'online' ? 0 : 1;
      const bOnline = b.ubicacion?.tipo === 'online' ? 0 : 1;
      if (aOnline !== bOnline) return aOnline - bOnline;
      return b.cantidad - a.cantidad;
    })[0];
  }

  // Libera reservas de carrito vencidas (expiraEn < ahora) antes de chequear
  // disponibilidad — sin esto, "reservado" nunca bajaba y el stock disponible
  // quedaba descontado para siempre aunque el cliente nunca haya pagado.
  private async releaseExpired(itemId: number) {
    const vencidos = await this.prisma.carritoDetalle.findMany({ where: { itemId, expiraEn: { lt: new Date() } } });
    if (!vencidos.length) return;

    const stocks = await this.prisma.stock.findMany({ where: { itemId }, include: { ubicacion: true } });
    const stockReserva = this.pickReservationStock(stocks);
    const totalVencido = vencidos.reduce((a, d) => a + d.cantidad, 0);

    await this.prisma.$transaction([
      this.prisma.carritoDetalle.deleteMany({ where: { id: { in: vencidos.map((d) => d.id) } } }),
      ...(stockReserva
        ? [this.prisma.stock.update({ where: { id: stockReserva.id }, data: { reservado: Math.max(0, stockReserva.reservado - totalVencido) } })]
        : []),
    ]);
  }

  // Agregar item al carrito con reserva temporal. `cantidad` se SUMA a lo que
  // ya hubiera en esa línea (si el frontend quiere fijar un valor absoluto,
  // usa updateItem) y se refleja en Stock.reservado para que el stock
  // disponible de otros clientes baje mientras dura la reserva.
  async addItem(carritoId: number, itemId: number, cantidad: number) {
    await this.releaseExpired(itemId);

    const stocks = await this.prisma.stock.findMany({ where: { itemId }, include: { ubicacion: true } });
    const totalDisponible = stocks.reduce((a, s) => a + (s.cantidad - s.reservado), 0);
    if (totalDisponible < cantidad) throw new BadRequestException('Stock insuficiente');

    const existing = await this.prisma.carritoDetalle.findFirst({ where: { carritoId, itemId } });
    const stockReserva = this.pickReservationStock(stocks);
    const expiraEn = new Date(Date.now() + 30 * 60 * 1000); // 30 minutos

    const [detalle] = await this.prisma.$transaction([
      existing
        ? this.prisma.carritoDetalle.update({
            where: { id: existing.id },
            data: { cantidad: existing.cantidad + cantidad, expiraEn },
            include: { item: { include: { producto: true } } },
          })
        : this.prisma.carritoDetalle.create({
            data: { carritoId, itemId, cantidad, expiraEn },
            include: { item: { include: { producto: true } } },
          }),
      ...(stockReserva ? [this.prisma.stock.update({ where: { id: stockReserva.id }, data: { reservado: { increment: cantidad } } })] : []),
    ]);
    return detalle;
  }

  // Actualizar cantidad (valor absoluto) — ajusta Stock.reservado por la
  // diferencia contra la cantidad anterior.
  async updateItem(detalleId: number, cantidad: number) {
    if (cantidad <= 0) return this.removeItem(detalleId);

    const existing = await this.prisma.carritoDetalle.findUnique({ where: { id: detalleId } });
    if (!existing) throw new NotFoundException('Ítem de carrito no encontrado');

    const delta = cantidad - existing.cantidad;
    const stocks = await this.prisma.stock.findMany({ where: { itemId: existing.itemId }, include: { ubicacion: true } });
    if (delta > 0) {
      const totalDisponible = stocks.reduce((a, s) => a + (s.cantidad - s.reservado), 0);
      if (totalDisponible < delta) throw new BadRequestException('Stock insuficiente');
    }
    const stockReserva = this.pickReservationStock(stocks);

    const [detalle] = await this.prisma.$transaction([
      this.prisma.carritoDetalle.update({ where: { id: detalleId }, data: { cantidad } }),
      ...(stockReserva && delta !== 0
        ? [this.prisma.stock.update({ where: { id: stockReserva.id }, data: { reservado: Math.max(0, stockReserva.reservado + delta) } })]
        : []),
    ]);
    return detalle;
  }

  // Eliminar item — libera lo que esa línea tenía reservado.
  async removeItem(detalleId: number) {
    const existing = await this.prisma.carritoDetalle.findUnique({ where: { id: detalleId } });
    if (!existing) throw new NotFoundException('Ítem de carrito no encontrado');

    const stocks = await this.prisma.stock.findMany({ where: { itemId: existing.itemId }, include: { ubicacion: true } });
    const stockReserva = this.pickReservationStock(stocks);

    const [deleted] = await this.prisma.$transaction([
      this.prisma.carritoDetalle.delete({ where: { id: detalleId } }),
      ...(stockReserva
        ? [this.prisma.stock.update({ where: { id: stockReserva.id }, data: { reservado: Math.max(0, stockReserva.reservado - existing.cantidad) } })]
        : []),
    ]);
    return deleted;
  }

  // Vaciar carrito — libera lo reservado de cada item antes de borrar las líneas.
  async clear(carritoId: number) {
    const detalles = await this.prisma.carritoDetalle.findMany({ where: { carritoId } });
    const porItem = new Map<number, number>();
    for (const d of detalles) porItem.set(d.itemId, (porItem.get(d.itemId) ?? 0) + d.cantidad);

    const releases = (
      await Promise.all(
        [...porItem.entries()].map(async ([itemId, cant]) => {
          const stocks = await this.prisma.stock.findMany({ where: { itemId }, include: { ubicacion: true } });
          const stockReserva = this.pickReservationStock(stocks);
          return stockReserva
            ? [this.prisma.stock.update({ where: { id: stockReserva.id }, data: { reservado: Math.max(0, stockReserva.reservado - cant) } })]
            : [];
        }),
      )
    ).flat();

    await this.prisma.$transaction([this.prisma.carritoDetalle.deleteMany({ where: { carritoId } }), ...releases]);
    return { message: 'Carrito vaciado' };
  }

  private enrichCart(carrito: any) {
    const subtotal = carrito.detalles.reduce((acc: number, d: any) => {
      const precio = Number(d.item.producto.precioBase) + Number(d.item.variante?.precioExtra || 0);
      return acc + precio * d.cantidad;
    }, 0);
    return { ...carrito, subtotal };
  }
}
