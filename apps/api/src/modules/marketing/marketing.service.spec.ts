import { BadRequestException } from '@nestjs/common';
import { MarketingService } from './marketing.service';

describe('MarketingService', () => {
  let service: MarketingService;
  let prisma: any;
  let gateway: any;

  beforeEach(() => {
    prisma = {
      oferta: { findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), findUnique: jest.fn() },
      ofertaItem: { deleteMany: jest.fn(), createMany: jest.fn(), delete: jest.fn() },
      cupon: { findMany: jest.fn(), create: jest.fn(), findUnique: jest.fn() },
      $transaction: jest.fn((arr: any[]) => Promise.all(arr)),
    };
    gateway = { emitSync: jest.fn(), emitPublicSync: jest.fn() };
    service = new MarketingService(prisma, gateway);
  });

  describe('getOfertas (público)', () => {
    it('solo trae ofertas activas y dentro del rango de fechas vigente', async () => {
      service.getOfertas();
      const where = prisma.oferta.findMany.mock.calls[0][0].where;
      expect(where.activa).toBe(true);
      expect(where.fechaInicio.lte).toBeInstanceOf(Date);
      expect(where.fechaFin.gte).toBeInstanceOf(Date);
    });
  });

  describe('createOferta', () => {
    it('rechaza sin nombre', async () => {
      await expect(service.createOferta({ valor: 10 })).rejects.toThrow(BadRequestException);
    });

    it('rechaza sin valor', async () => {
      await expect(service.createOferta({ nombre: 'Verano' })).rejects.toThrow(BadRequestException);
    });

    it('fuerza fechaFin con solo fecha (YYYY-MM-DD) al final del día, no medianoche UTC', async () => {
      prisma.oferta.create.mockResolvedValue({ id: 1 });
      await service.createOferta({ nombre: 'Verano', valor: 10, fechaFin: '2026-08-15' });
      const data = prisma.oferta.create.mock.calls[0][0].data;
      expect(data.fechaFin.getHours()).toBe(23);
      expect(data.fechaFin.getMinutes()).toBe(59);
    });

    it('usa 30 días desde hoy como fechaFin por defecto si no se envía', async () => {
      prisma.oferta.create.mockResolvedValue({ id: 1 });
      await service.createOferta({ nombre: 'Verano', valor: 10 });
      const data = prisma.oferta.create.mock.calls[0][0].data;
      const diffDays = Math.round((data.fechaFin.getTime() - Date.now()) / 86400000);
      expect(diffDays).toBe(30);
    });

    it('notifica por el canal interno y el público', async () => {
      prisma.oferta.create.mockResolvedValue({ id: 7 });
      await service.createOferta({ nombre: 'Verano', valor: 10 });
      expect(gateway.emitSync).toHaveBeenCalledWith('ofertas', { id: 7 });
      expect(gateway.emitPublicSync).toHaveBeenCalledWith('ofertas', { id: 7 });
    });
  });

  describe('updateOferta', () => {
    it('solo actualiza los campos presentes en el body (parcial)', async () => {
      prisma.oferta.update.mockResolvedValue({ id: 1 });
      await service.updateOferta(1, { activa: false });
      expect(prisma.oferta.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { activa: false } });
    });

    it('también invalida el caché público de productos (el precio con descuento puede cambiar)', async () => {
      prisma.oferta.update.mockResolvedValue({ id: 1 });
      await service.updateOferta(1, { activa: false });
      expect(gateway.emitPublicSync).toHaveBeenCalledWith('productos');
    });
  });

  describe('deleteOferta', () => {
    it('borra primero los OfertaItem y luego la Oferta, en una transacción', async () => {
      await service.deleteOferta(5);
      expect(prisma.ofertaItem.deleteMany).toHaveBeenCalledWith({ where: { ofertaId: 5 } });
      expect(prisma.oferta.delete).toHaveBeenCalledWith({ where: { id: 5 } });
      expect(prisma.$transaction).toHaveBeenCalled();
    });
  });

  describe('addOfertaItems', () => {
    it('rechaza una lista vacía de items', async () => {
      await expect(service.addOfertaItems(1, [])).rejects.toThrow(BadRequestException);
    });

    it('usa skipDuplicates para no fallar si el item ya estaba en la campaña', async () => {
      prisma.oferta.findUnique.mockResolvedValue({ id: 1 });
      await service.addOfertaItems(1, [10, 20]);
      expect(prisma.ofertaItem.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
    });
  });

  describe('createCupon', () => {
    it('rechaza sin código', async () => {
      await expect(service.createCupon({ descuento: 10 })).rejects.toThrow(BadRequestException);
    });

    it('rechaza sin descuento', async () => {
      await expect(service.createCupon({ codigo: 'VERANO10' })).rejects.toThrow(BadRequestException);
    });

    it('mapea tipoDescuento del formulario al campo "tipo" del modelo', async () => {
      prisma.cupon.create.mockResolvedValue({ id: 1 });
      await service.createCupon({ codigo: 'promo', descuento: 10, tipoDescuento: 'MONTO_FIJO' });
      const data = prisma.cupon.create.mock.calls[0][0].data;
      expect(data.tipo).toBe('MONTO_FIJO');
      expect(data).not.toHaveProperty('tipoDescuento');
    });

    it('mapea limiteUsos del formulario al campo "maxUsos" del modelo', async () => {
      prisma.cupon.create.mockResolvedValue({ id: 1 });
      await service.createCupon({ codigo: 'promo', descuento: 10, limiteUsos: 50 });
      const data = prisma.cupon.create.mock.calls[0][0].data;
      expect(data.maxUsos).toBe(50);
    });

    it('guarda el código siempre en mayúsculas', async () => {
      prisma.cupon.create.mockResolvedValue({ id: 1 });
      await service.createCupon({ codigo: 'promo10', descuento: 10 });
      const data = prisma.cupon.create.mock.calls[0][0].data;
      expect(data.codigo).toBe('PROMO10');
    });

    it('maxUsos queda null si no se envía límite ni en limiteUsos ni en maxUsos', async () => {
      prisma.cupon.create.mockResolvedValue({ id: 1 });
      await service.createCupon({ codigo: 'promo', descuento: 10 });
      const data = prisma.cupon.create.mock.calls[0][0].data;
      expect(data.maxUsos).toBeNull();
    });
  });

  describe('validateCupon', () => {
    it('normaliza el código a mayúsculas antes de buscarlo', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ codigo: 'PROMO10', activo: true, fechaFin: null, maxUsos: null, usos: 0 });
      await service.validateCupon('promo10');
      expect(prisma.cupon.findUnique).toHaveBeenCalledWith({ where: { codigo: 'PROMO10' } });
    });

    it('rechaza si el cupón no existe o está inactivo', async () => {
      prisma.cupon.findUnique.mockResolvedValue(null);
      await expect(service.validateCupon('NOEXISTE')).rejects.toThrow(BadRequestException);
    });

    it('rechaza un cupón vencido', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ codigo: 'VIEJO', activo: true, fechaFin: new Date('2000-01-01'), maxUsos: null, usos: 0 });
      await expect(service.validateCupon('VIEJO')).rejects.toThrow(BadRequestException);
    });

    it('rechaza un cupón que ya alcanzó su límite de usos', async () => {
      prisma.cupon.findUnique.mockResolvedValue({ codigo: 'AGOTADO', activo: true, fechaFin: null, maxUsos: 5, usos: 5 });
      await expect(service.validateCupon('AGOTADO')).rejects.toThrow(BadRequestException);
    });

    it('devuelve el cupón cuando es válido', async () => {
      const cupon = { codigo: 'OK10', activo: true, fechaFin: null, maxUsos: 5, usos: 1 };
      prisma.cupon.findUnique.mockResolvedValue(cupon);
      await expect(service.validateCupon('OK10')).resolves.toEqual(cupon);
    });
  });
});
