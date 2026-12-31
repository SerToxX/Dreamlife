import { BadRequestException } from '@nestjs/common';
import { FinanceService } from './finance.service';

describe('FinanceService', () => {
  let service: FinanceService;
  let prisma: any;
  let gateway: any;

  beforeEach(() => {
    prisma = {
      ingreso: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { monto: 0 }, _count: 0 }) },
      gasto: { create: jest.fn(), findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { monto: 0 }, _count: 0 }), groupBy: jest.fn().mockResolvedValue([]) },
      venta: { findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 }, _count: 0 }) },
    };
    gateway = { emitSync: jest.fn() };
    service = new FinanceService(prisma, gateway);
  });

  describe('createIngreso / createGasto', () => {
    it('usa "general" como categoría por defecto si no se envía', async () => {
      prisma.ingreso.create.mockResolvedValue({ id: 1 });
      await service.createIngreso({ descripcion: 'x', monto: 10 });
      expect(prisma.ingreso.create).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ categoria: 'general' }) }),
      );
    });

    it('notifica por el gateway al crear un gasto', async () => {
      prisma.gasto.create.mockResolvedValue({ id: 5 });
      await service.createGasto({ descripcion: 'x', monto: 10 });
      expect(gateway.emitSync).toHaveBeenCalledWith('finanzas', { tipo: 'gasto', id: 5 });
    });
  });

  describe('getIngresos', () => {
    it('combina ingresos manuales y ventas confirmadas como "ingresos", ordenados por fecha desc', async () => {
      prisma.ingreso.findMany.mockResolvedValue([{ id: 1, descripcion: 'Manual', monto: 50, categoria: 'general', fecha: new Date('2024-01-01') }]);
      prisma.venta.findMany.mockResolvedValue([
        { id: 9, total: 100, createdAt: new Date('2024-06-01'), cliente: null, detalles: [] },
      ]);

      const result = await service.getIngresos({});

      expect(result.data).toHaveLength(2);
      expect(result.data[0]).toMatchObject({ tipo: 'venta', ventaId: 9 });
      expect(result.total).toBe(150);
    });

    it('excluye ventas CANCELADO/PENDIENTE de la consulta', async () => {
      await service.getIngresos({});
      const where = prisma.venta.findMany.mock.calls[0][0].where;
      expect(where.estado.notIn).toEqual(['CANCELADO', 'PENDIENTE']);
    });

    it('cuando se filtra por una categoría distinta de "ventas", excluye las ventas del resultado', async () => {
      prisma.venta.findMany.mockResolvedValue([{ id: 9, total: 100, createdAt: new Date(), cliente: null, detalles: [] }]);
      const result = await service.getIngresos({ categoria: 'donaciones' });
      expect(result.data.find((d: any) => d.tipo === 'venta')).toBeUndefined();
    });

    it('filtra por texto de búsqueda tanto en descripción como en productos de la venta', async () => {
      prisma.venta.findMany.mockResolvedValue([
        {
          id: 1,
          total: 10,
          createdAt: new Date(),
          cliente: null,
          detalles: [{ item: { producto: { nombre: 'Taza mágica' } } }],
        },
        { id: 2, total: 20, createdAt: new Date(), cliente: null, detalles: [{ item: { producto: { nombre: 'Llavero' } } }] },
      ]);

      const result = await service.getIngresos({ search: 'mágica' });

      expect(result.data).toHaveLength(1);
      expect(result.data[0].ventaId).toBe(1);
    });

    it('sin rango de fechas, acota a los últimos 12 meses en vez de traer todo el historial (ingresos manuales y ventas)', async () => {
      await service.getIngresos({});

      const whereIngreso = prisma.ingreso.findMany.mock.calls[0][0].where;
      const whereVenta = prisma.venta.findMany.mock.calls[0][0].where;

      for (const where of [whereIngreso, whereVenta]) {
        const rango = where.fecha ?? where.createdAt;
        expect(rango.gte).toBeInstanceOf(Date);
        expect(rango.lte).toBeInstanceOf(Date);
        const diffDias = (rango.lte.getTime() - rango.gte.getTime()) / (1000 * 60 * 60 * 24);
        expect(diffDias).toBeGreaterThan(300);
        expect(diffDias).toBeLessThan(400);
      }
    });
  });

  describe('getGastos', () => {
    it('suma el total de los gastos encontrados', async () => {
      prisma.gasto.findMany.mockResolvedValue([{ monto: 10 }, { monto: 15 }]);
      const result = await service.getGastos({});
      expect(result.total).toBe(25);
      expect(result.cantidad).toBe(2);
    });

    it('sin rango de fechas, acota a los últimos 12 meses en vez de traer todo el historial', async () => {
      await service.getGastos({});
      const { gte: from, lte: to } = prisma.gasto.findMany.mock.calls[0][0].where.fecha;
      expect(from).toBeInstanceOf(Date);
      expect(to).toBeInstanceOf(Date);
      const diffDias = (to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24);
      expect(diffDias).toBeGreaterThan(300);
      expect(diffDias).toBeLessThan(400);
    });
  });

  describe('getSerie', () => {
    it('genera 14 cubetas diarias por defecto para granularidad "dia"', async () => {
      const result = await service.getSerie('dia');
      expect(result).toHaveLength(14);
    });

    it('genera 6 cubetas mensuales por defecto para granularidad "mes"', async () => {
      const result = await service.getSerie('mes');
      expect(result).toHaveLength(6);
    });

    it('genera 5 cubetas anuales por defecto para granularidad "anio"', async () => {
      const result = await service.getSerie('anio');
      expect(result).toHaveLength(5);
    });

    it('respeta el rango from/to en vez del default cuando se especifica', async () => {
      const from = new Date('2024-01-01');
      const to = new Date('2024-01-05');
      const result = await service.getSerie('dia', from, to);
      expect(result).toHaveLength(5);
    });

    it('rechaza con un error claro en vez de truncar la serie en silencio si el rango excede el máximo de cubetas', async () => {
      const from = new Date('2024-01-01');
      const to = new Date('2024-12-31'); // 366 días > 60 cubetas diarias
      await expect(service.getSerie('dia', from, to)).rejects.toThrow(BadRequestException);
    });

    it('suma ventas + ingresos manuales como "ingresos" de cada cubeta', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 100 } });
      prisma.ingreso.aggregate.mockResolvedValue({ _sum: { monto: 30 } });
      prisma.gasto.aggregate.mockResolvedValue({ _sum: { monto: 20 } });

      const result = await service.getSerie('dia', new Date('2024-01-01'), new Date('2024-01-01'));

      expect(result[0]).toMatchObject({ ingresos: 130, gastos: 20 });
    });
  });

  describe('getResumen', () => {
    it('ingresos = ventas confirmadas + ingresos manuales (nunca duplica ni ignora ninguno)', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 700 }, _count: 5 });
      prisma.ingreso.aggregate.mockResolvedValue({ _sum: { monto: 300 }, _count: 2 });
      prisma.gasto.aggregate.mockResolvedValue({ _sum: { monto: 400 }, _count: 3 });

      const result = await service.getResumen();

      expect(result.ingresos).toBe(1000);
      expect(result.gastos).toBe(400);
      expect(result.gananciaNeta).toBe(600);
    });

    it('ordena categoriasEgresos de mayor a menor monto', async () => {
      prisma.gasto.groupBy.mockResolvedValue([
        { categoria: 'Insumos', _sum: { monto: 50 } },
        { categoria: 'Alquiler', _sum: { monto: 500 } },
      ]);

      const result = await service.getResumen();

      expect(result.categoriasEgresos[0].categoria).toBe('Alquiler');
      expect(result.categoriasEgresos[1].categoria).toBe('Insumos');
    });

    it('usa "general" cuando la categoría de un gasto viene null', async () => {
      prisma.gasto.groupBy.mockResolvedValue([{ categoria: null, _sum: { monto: 10 } }]);
      const result = await service.getResumen();
      expect(result.categoriasEgresos[0].categoria).toBe('general');
    });
  });
});
