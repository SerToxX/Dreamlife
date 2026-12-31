import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CartService } from './cart.service';

describe('CartService', () => {
  let service: CartService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      carrito: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
      carritoDetalle: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      stock: { findMany: jest.fn().mockResolvedValue([]), update: jest.fn() },
      $transaction: jest.fn((ops: any[]) => Promise.all(ops)),
    };
    service = new CartService(prisma);
  });

  describe('getOrCreate', () => {
    it('rechaza si no hay clienteId ni sessionId', async () => {
      await expect(service.getOrCreate()).rejects.toThrow(BadRequestException);
    });

    it('crea un carrito nuevo si no existe uno activo para el cliente', async () => {
      prisma.carrito.findFirst.mockResolvedValue(null);
      prisma.carrito.create.mockResolvedValue({ id: 1, detalles: [] });

      const result = await service.getOrCreate(10);

      expect(prisma.carrito.create).toHaveBeenCalledWith(expect.objectContaining({ data: { clienteId: 10 } }));
      expect(result.subtotal).toBe(0);
    });

    it('reutiliza el carrito existente por sessionId en vez de crear uno nuevo', async () => {
      prisma.carrito.findFirst.mockResolvedValue({ id: 2, detalles: [] });

      await service.getOrCreate(undefined, 'sess-123');

      expect(prisma.carrito.create).not.toHaveBeenCalled();
      expect(prisma.carrito.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sessionId: 'sess-123' } }),
      );
    });

    it('calcula el subtotal sumando precioBase + precioExtra de la variante por cada línea', async () => {
      prisma.carrito.findFirst.mockResolvedValue({
        id: 1,
        detalles: [
          { cantidad: 2, item: { producto: { precioBase: 50 }, variante: { precioExtra: 10 } } },
          { cantidad: 1, item: { producto: { precioBase: 30 }, variante: null } },
        ],
      });

      const result = await service.getOrCreate(5);

      // (50+10)*2 + (30+0)*1 = 150
      expect(result.subtotal).toBe(150);
    });
  });

  describe('addItem', () => {
    it('rechaza cuando el stock disponible (cantidad - reservado) es menor al pedido', async () => {
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 5, reservado: 4 }]);
      await expect(service.addItem(1, 99, 3)).rejects.toThrow(BadRequestException);
    });

    it('suma el stock disponible de varios depósitos antes de decidir', async () => {
      prisma.stock.findMany.mockResolvedValue([
        { id: 1, cantidad: 5, reservado: 4 },
        { id: 2, cantidad: 10, reservado: 0 },
      ]);
      prisma.carritoDetalle.findFirst.mockResolvedValue(null);
      prisma.carritoDetalle.create.mockResolvedValue({ id: 1 });

      await service.addItem(1, 99, 8);

      expect(prisma.carritoDetalle.create).toHaveBeenCalled();
    });

    it('suma a la cantidad existente en vez de sobrescribirla cuando el item ya está en el carrito', async () => {
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 100, reservado: 0 }]);
      prisma.carritoDetalle.findFirst.mockResolvedValue({ id: 7, itemId: 99, cantidad: 2 });
      prisma.carritoDetalle.update.mockResolvedValue({ id: 7, cantidad: 5 });

      await service.addItem(1, 99, 3);

      expect(prisma.carritoDetalle.create).not.toHaveBeenCalled();
      expect(prisma.carritoDetalle.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 7 }, data: expect.objectContaining({ cantidad: 5 }) }), // 2 + 3
      );
    });

    it('reserva (Stock.reservado) solo lo recién agregado, no el total acumulado', async () => {
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 100, reservado: 10 }]);
      prisma.carritoDetalle.findFirst.mockResolvedValue({ id: 7, itemId: 99, cantidad: 2 });
      prisma.carritoDetalle.update.mockResolvedValue({ id: 7, cantidad: 5 });

      await service.addItem(1, 99, 3);

      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { reservado: { increment: 3 } } });
    });

    it('libera reservas vencidas del mismo item antes de chequear disponibilidad', async () => {
      prisma.carritoDetalle.findMany.mockResolvedValue([{ id: 50, itemId: 99, cantidad: 4, expiraEn: new Date(0) }]);
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 10, reservado: 4 }]);
      prisma.carritoDetalle.findFirst.mockResolvedValue(null);
      prisma.carritoDetalle.create.mockResolvedValue({ id: 2 });

      // Sin liberar la reserva vencida, disponible sería 10-4=6 (igual alcanzaría para 6,
      // pero si hubiera más reservado vencido sí marcaría la diferencia); lo que importa
      // acá es que se intenta liberar antes de seguir.
      await service.addItem(1, 99, 6);

      expect(prisma.carritoDetalle.deleteMany).toHaveBeenCalledWith({ where: { id: { in: [50] } } });
      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { reservado: 0 } }); // max(0, 4-4)
    });
  });

  describe('updateItem', () => {
    it('elimina la línea en vez de dejar cantidad 0 o negativa', async () => {
      prisma.carritoDetalle.findUnique.mockResolvedValue({ id: 5, itemId: 99, cantidad: 2 });
      prisma.carritoDetalle.delete.mockResolvedValue({});
      await service.updateItem(5, 0);
      expect(prisma.carritoDetalle.delete).toHaveBeenCalledWith({ where: { id: 5 } });
      expect(prisma.carritoDetalle.update).not.toHaveBeenCalled();
    });

    it('lanza NotFoundException si la línea no existe', async () => {
      prisma.carritoDetalle.findUnique.mockResolvedValue(null);
      await expect(service.updateItem(999, 2)).rejects.toThrow(NotFoundException);
    });

    it('actualiza la cantidad cuando es positiva y ajusta reservado por la diferencia', async () => {
      prisma.carritoDetalle.findUnique.mockResolvedValue({ id: 5, itemId: 99, cantidad: 1 });
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 20, reservado: 1 }]);
      prisma.carritoDetalle.update.mockResolvedValue({ id: 5, cantidad: 4 });

      await service.updateItem(5, 4);

      expect(prisma.carritoDetalle.update).toHaveBeenCalledWith({ where: { id: 5 }, data: { cantidad: 4 } });
      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { reservado: 4 } }); // 1 + (4-1)
    });

    it('rechaza si el incremento pedido supera el stock disponible', async () => {
      prisma.carritoDetalle.findUnique.mockResolvedValue({ id: 5, itemId: 99, cantidad: 1 });
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 2, reservado: 1 }]);
      await expect(service.updateItem(5, 10)).rejects.toThrow(BadRequestException);
      expect(prisma.carritoDetalle.update).not.toHaveBeenCalled();
    });
  });

  describe('removeItem', () => {
    it('lanza NotFoundException si la línea no existe', async () => {
      prisma.carritoDetalle.findUnique.mockResolvedValue(null);
      await expect(service.removeItem(999)).rejects.toThrow(NotFoundException);
    });

    it('libera lo reservado de esa línea al eliminarla', async () => {
      prisma.carritoDetalle.findUnique.mockResolvedValue({ id: 5, itemId: 99, cantidad: 3 });
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 20, reservado: 3 }]);
      prisma.carritoDetalle.delete.mockResolvedValue({ id: 5 });

      await service.removeItem(5);

      expect(prisma.carritoDetalle.delete).toHaveBeenCalledWith({ where: { id: 5 } });
      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { reservado: 0 } });
    });
  });

  describe('clear', () => {
    it('borra todas las líneas del carrito y libera lo reservado de cada item', async () => {
      prisma.carritoDetalle.findMany.mockResolvedValue([{ id: 1, itemId: 99, cantidad: 2 }]);
      prisma.stock.findMany.mockResolvedValue([{ id: 1, cantidad: 10, reservado: 2 }]);
      prisma.carritoDetalle.deleteMany.mockResolvedValue({ count: 1 });

      const result = await service.clear(1);

      expect(prisma.carritoDetalle.deleteMany).toHaveBeenCalledWith({ where: { carritoId: 1 } });
      expect(prisma.stock.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { reservado: 0 } });
      expect(result).toEqual({ message: 'Carrito vaciado' });
    });
  });
});
