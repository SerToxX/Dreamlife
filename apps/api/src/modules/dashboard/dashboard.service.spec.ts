import { DashboardService } from './dashboard.service';

describe('DashboardService', () => {
  let service: DashboardService;
  let prisma: any;
  let finance: any;

  beforeEach(() => {
    prisma = {
      cliente: { count: jest.fn().mockResolvedValue(0) },
      producto: { count: jest.fn().mockResolvedValue(0) },
      stock: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      venta: { count: jest.fn().mockResolvedValue(0), aggregate: jest.fn().mockResolvedValue({ _sum: { total: 0 }, _count: 0 }), groupBy: jest.fn().mockResolvedValue([]) },
      gasto: { aggregate: jest.fn().mockResolvedValue({ _sum: { monto: 0 } }) },
      ingreso: { aggregate: jest.fn().mockResolvedValue({ _sum: { monto: 0 } }) },
      ventaDetalle: { groupBy: jest.fn().mockResolvedValue([]) },
      productoItem: { findUnique: jest.fn() },
    };
    finance = {
      getResumen: jest.fn().mockResolvedValue({ ingresos: 1000, gastos: 400, gananciaNeta: 600, cantidadVentas: 10, categoriasEgresos: [] }),
      getSerie: jest.fn().mockResolvedValue([]),
    };
    service = new DashboardService(prisma, finance);
  });

  describe('getSummary', () => {
    it('arma el rango de "hoy" como un solo día', async () => {
      await service.getSummary('hoy');
      const finFrom = finance.getResumen.mock.calls[0][0];
      const finTo = finance.getResumen.mock.calls[0][1];
      expect(finTo.getTime() - finFrom.getTime()).toBeLessThan(25 * 60 * 60 * 1000);
    });

    it('arma el rango de "semana" como 7 días', async () => {
      await service.getSummary('semana');
      const finFrom = finance.getResumen.mock.calls[0][0];
      const finTo = finance.getResumen.mock.calls[0][1];
      const diffDays = Math.round((finTo.getTime() - finFrom.getTime()) / 86400000);
      expect(diffDays).toBe(7);
    });

    it('cae al rango por defecto (7 días) con un período desconocido', async () => {
      await service.getSummary('periodo-invalido');
      const finFrom = finance.getResumen.mock.calls[0][0];
      const finTo = finance.getResumen.mock.calls[0][1];
      const diffDays = Math.round((finTo.getTime() - finFrom.getTime()) / 86400000);
      expect(diffDays).toBe(7);
    });

    it('arma el resumen combinando ventasHoy, finanzas del período y contadores', async () => {
      prisma.venta.aggregate.mockResolvedValue({ _sum: { total: 500 }, _count: 3 });
      prisma.cliente.count.mockResolvedValue(42);

      const result = await service.getSummary('mes');

      expect(result).toMatchObject({
        ventasHoy: { monto: 500, cantidad: 3 },
        ventasPeriodo: { monto: 1000, cantidad: 10 },
        totalClientes: 42,
        ingresos: 1000,
        egresos: 400,
        gananciaNeta: 600,
      });
    });
  });

  describe('getSalesChart', () => {
    it('para "hoy" arma 24 puntos (uno por hora)', async () => {
      const result = await service.getSalesChart('hoy');
      expect(result).toHaveLength(24);
      expect(result[0].fecha).toBe('00:00');
    });

    it('para otros períodos delega en finance.getSerie con granularidad diaria', async () => {
      finance.getSerie.mockResolvedValue([{ mes: '2026-01-01', ingresos: 10, gastos: 2 }]);
      const result = await service.getSalesChart('semana');
      expect(finance.getSerie).toHaveBeenCalledWith('dia', expect.any(Date), expect.any(Date));
      expect(result).toEqual([{ fecha: '2026-01-01', ingresos: 10, egresos: 2 }]);
    });

    it('para "año" agrupa por mes en vez de por día', async () => {
      await service.getSalesChart('año');
      expect(finance.getSerie).toHaveBeenCalledWith('mes', expect.any(Date), expect.any(Date));
    });
  });

  describe('getStockHealth', () => {
    it('clasifica en ok/bajo/agotado según la cantidad', async () => {
      prisma.stock.findMany.mockResolvedValue([{ cantidad: 0 }, { cantidad: 3 }, { cantidad: 50 }, { cantidad: 5 }]);
      const result = await service.getStockHealth();
      expect(result).toEqual({ ok: 1, bajo: 2, agotado: 1, total: 4 });
    });
  });

  describe('getExpensesByCategory', () => {
    it('reutiliza finance.getResumen en vez de duplicar el cálculo', async () => {
      finance.getResumen.mockResolvedValue({ categoriasEgresos: [{ categoria: 'Insumos', monto: 100 }] });
      const result = await service.getExpensesByCategory('mes');
      expect(result).toEqual([{ categoria: 'Insumos', monto: 100 }]);
    });
  });

  describe('getRevenueByChannel', () => {
    it('excluye ventas CANCELADO/PENDIENTE del agrupado por canal', async () => {
      await service.getRevenueByChannel('mes');
      const where = prisma.venta.groupBy.mock.calls[0][0].where;
      expect(where.estado.notIn).toEqual(['CANCELADO', 'PENDIENTE']);
    });
  });
});
