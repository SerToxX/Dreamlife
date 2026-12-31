import { BadRequestException } from '@nestjs/common';
import { ReportsService } from './reports.service';
import { CLIENTE_SAFE_SELECT } from '../../common/prisma/safe-select';

describe('ReportsService', () => {
  let service: ReportsService;
  let prisma: any;
  let finance: any;
  let excel: any;

  beforeEach(() => {
    prisma = {
      venta: { findMany: jest.fn().mockResolvedValue([]), aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 }, _count: 0 }), groupBy: jest.fn().mockResolvedValue([]) },
      ventaDetalle: { groupBy: jest.fn().mockResolvedValue([]) },
      productoItem: { findUnique: jest.fn() },
      ubicacion: { findUnique: jest.fn() },
      gasto: { aggregate: jest.fn().mockResolvedValue({ _sum: { monto: 0 }, _count: 0 }), groupBy: jest.fn().mockResolvedValue([]) },
      ingreso: { aggregate: jest.fn().mockResolvedValue({ _sum: { monto: 0 } }) },
    };
    finance = { getIngresos: jest.fn().mockResolvedValue({ data: [] }), getGastos: jest.fn().mockResolvedValue({ data: [] }) };
    excel = { buildReportesWorkbook: jest.fn() };
    service = new ReportsService(prisma, finance, excel);
  });

  describe('getSales', () => {
    it('nunca trae el hash de la contraseña del cliente', () => {
      service.getSales(new Date(), new Date());
      const include = prisma.venta.findMany.mock.calls[0][0].include;
      expect(include.cliente.select).toEqual(CLIENTE_SAFE_SELECT);
    });

    it('excluye CANCELADO pero sí incluye PENDIENTE (a diferencia de otros reportes)', () => {
      service.getSales(new Date(), new Date());
      const where = prisma.venta.findMany.mock.calls[0][0].where;
      expect(where.estado.notIn).toEqual(['CANCELADO']);
    });
  });

  describe('exportExcel', () => {
    it('sin fechas, acota a los últimos 12 meses en vez de traer todo el historial', async () => {
      await service.exportExcel();
      const { gte: from, lte: to } = prisma.venta.findMany.mock.calls[0][0].where.createdAt;
      expect(to).toBeInstanceOf(Date);
      expect(from).toBeInstanceOf(Date);
      // Antes esto era epoch (1970) — ahora debe ser ~12 meses antes de `to`, nunca el inicio de los tiempos.
      const diffDias = (to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24);
      expect(diffDias).toBeGreaterThan(300);
      expect(diffDias).toBeLessThan(400);
    });

    it('arma el workbook con ventas, ingresos y egresos', async () => {
      await service.exportExcel(new Date('2024-01-01'), new Date('2024-01-31'));
      expect(excel.buildReportesWorkbook).toHaveBeenCalledWith(
        expect.objectContaining({ ventas: expect.anything(), ingresos: expect.anything(), egresos: expect.anything() }),
      );
    });
  });

  describe('getTopProducts', () => {
    it('excluye ventas CANCELADO y PENDIENTE aunque no se especifique from/to', async () => {
      await service.getTopProducts();
      const where = prisma.ventaDetalle.groupBy.mock.calls[0][0].where;
      expect(where).toEqual({ venta: { estado: { notIn: ['CANCELADO', 'PENDIENTE'] } } });
    });

    it('combina el filtro de estado con el rango de fechas cuando se especifica', async () => {
      const from = new Date('2024-01-01');
      const to = new Date('2024-01-31');
      await service.getTopProducts(from, to);
      const where = prisma.ventaDetalle.groupBy.mock.calls[0][0].where;
      expect(where).toEqual({ venta: { estado: { notIn: ['CANCELADO', 'PENDIENTE'] }, createdAt: { gte: from, lte: to } } });
    });

    it('arma unidades e ingresos a partir de la agrupación', async () => {
      prisma.ventaDetalle.groupBy.mockResolvedValue([{ itemId: 1, _sum: { cantidad: 5, precioVendido: 500 } }]);
      prisma.productoItem.findUnique.mockResolvedValue({ id: 1, producto: { nombre: 'Taza' } });

      const result = await service.getTopProducts();

      expect(result[0]).toMatchObject({ unidades: 5, ingresos: 500 });
    });
  });

  describe('getSalesByLocation', () => {
    it('usa "Online" cuando ubicacionId es null (venta sin local físico)', async () => {
      prisma.venta.groupBy.mockResolvedValue([{ ubicacionId: null, _sum: { total: 100 }, _count: 2 }]);
      const result = await service.getSalesByLocation();
      expect(result[0]).toMatchObject({ nombre: 'Online', total: 100 });
      expect(prisma.ubicacion.findUnique).not.toHaveBeenCalled();
    });

    it('excluye CANCELADO y PENDIENTE', async () => {
      await service.getSalesByLocation();
      const where = prisma.venta.groupBy.mock.calls[0][0].where;
      expect(where.estado.notIn).toEqual(['CANCELADO', 'PENDIENTE']);
    });
  });

  describe('getSalesByChannel', () => {
    it('traduce el canal a una etiqueta legible', async () => {
      prisma.venta.groupBy.mockResolvedValue([{ canal: 'TIENDA', _sum: { total: 100 }, _count: 1 }]);
      const result = await service.getSalesByChannel();
      expect(result[0].nombre).toBe('Tienda');
    });

    it('usa el código del canal tal cual si no hay etiqueta conocida', async () => {
      prisma.venta.groupBy.mockResolvedValue([{ canal: 'WHATSAPP', _sum: { total: 10 }, _count: 1 }]);
      const result = await service.getSalesByChannel();
      expect(result[0].nombre).toBe('WHATSAPP');
    });

    it('ordena de mayor a menor monto', async () => {
      prisma.venta.groupBy.mockResolvedValue([
        { canal: 'ONLINE', _sum: { total: 50 }, _count: 1 },
        { canal: 'TIENDA', _sum: { total: 500 }, _count: 1 },
      ]);
      const result = await service.getSalesByChannel();
      expect(result[0].canal).toBe('TIENDA');
    });
  });

  describe('getFinancialChart', () => {
    it('genera un punto por día dentro del rango (inclusive)', async () => {
      // Construidas en hora LOCAL (no ISO string, que Date parsea en UTC) para
      // no depender de la zona horaria en la que corren los tests.
      const from = new Date(2024, 0, 1);
      const to = new Date(2024, 0, 5);
      const result = await service.getFinancialChart(from, to);
      expect(result).toHaveLength(5);
      expect(result[0].fecha).toBe('2024-01-01');
      expect(result[4].fecha).toBe('2024-01-05');
    });

    it('rechaza con un error claro si el rango supera los 180 días, en vez de disparar miles de queries', async () => {
      const from = new Date(2024, 0, 1);
      const to = new Date(2025, 0, 1); // > 180 días
      await expect(service.getFinancialChart(from, to)).rejects.toThrow(BadRequestException);
    });
  });

  describe('getExpensesByCategory', () => {
    it('usa "Sin categoría" cuando viene null', async () => {
      prisma.gasto.groupBy.mockResolvedValue([{ categoria: null, _sum: { monto: 20 }, _count: 1 }]);
      const result = await service.getExpensesByCategory(new Date(), new Date());
      expect(result[0].categoria).toBe('Sin categoría');
    });

    it('ordena de mayor a menor monto', async () => {
      prisma.gasto.groupBy.mockResolvedValue([
        { categoria: 'Insumos', _sum: { monto: 10 }, _count: 1 },
        { categoria: 'Alquiler', _sum: { monto: 100 }, _count: 1 },
      ]);
      const result = await service.getExpensesByCategory(new Date(), new Date());
      expect(result[0].categoria).toBe('Alquiler');
    });
  });

  describe('getSummary', () => {
    it('ticketPromedio es 0 cuando no hubo ventas (evita división por cero)', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 0 }, _count: 0 });
      const result = await service.getSummary(new Date(), new Date());
      expect(result.ticketPromedio).toBe(0);
    });

    it('margenPorcentaje es 0 cuando no hubo ingresos (evita división por cero)', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 0 }, _count: 0 });
      prisma.ingreso.aggregate.mockResolvedValue({ _sum: { monto: 0 } });
      const result = await service.getSummary(new Date(), new Date());
      expect(result.margenPorcentaje).toBe(0);
    });

    it('calcula ticketPromedio y margenPorcentaje correctamente con datos reales', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 1000 }, _count: 4 });
      prisma.gasto.aggregate.mockResolvedValue({ _sum: { monto: 200 }, _count: 1 });
      prisma.ingreso.aggregate.mockResolvedValue({ _sum: { monto: 0 } });

      const result = await service.getSummary(new Date(), new Date());

      expect(result.ticketPromedio).toBe(250); // 1000/4
      expect(result.margenPorcentaje).toBe(80); // (1000-200)/1000*100
    });

    it('ticketPromedio no se infla con ingresos manuales (solo divide ventas, no ingresos totales)', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 1000 }, _count: 4 });
      prisma.gasto.aggregate.mockResolvedValue({ _sum: { monto: 0 }, _count: 0 });
      prisma.ingreso.aggregate.mockResolvedValue({ _sum: { monto: 500 } }); // ingreso manual grande, 0 ventas nuevas

      const result = await service.getSummary(new Date(), new Date());

      expect(result.ingresos).toBe(1500); // sí entra en el ingreso total
      expect(result.ticketPromedio).toBe(250); // pero el ticket promedio sigue siendo 1000/4, no 1500/4
    });
  });
});
