import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FinanceService } from '../finance/finance.service';
import { ExcelService } from '../../common/excel/excel.service';
import { CLIENTE_SAFE_SELECT } from '../../common/prisma/safe-select';

@Injectable()
export class ReportsService {
  constructor(private prisma: PrismaService, private finance: FinanceService, private excel: ExcelService) {}

  getSales(from: Date, to: Date) {
    return this.prisma.venta.findMany({
      where: { createdAt: { gte: from, lte: to }, estado: { notIn: ['CANCELADO'] } },
      include: { cliente: { select: CLIENTE_SAFE_SELECT }, detalles: { include: { item: { include: { producto: true } } } }, pagos: true, ubicacion: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async exportExcel(from?: Date, to?: Date) {
    // Sin filtro de fechas (botón "Exportar" tocado tal cual, sin elegir un
    // rango antes), esto traía TODAS las ventas desde el inicio de los
    // tiempos con relaciones completas por cada una — bajo carga llegó a
    // tardar 52s (ver prueba de Estrés). Se acota a los últimos 12 meses por
    // defecto, igual que finance.service.ts (getIngresos/getGastos ya
    // aplican su propio default de 12 meses si no se les pasa rango).
    const hasta = to ?? new Date();
    const desde = from ?? new Date(hasta.getFullYear(), hasta.getMonth() - 12, hasta.getDate());

    const [ventas, ingresosRes, egresosRes] = await Promise.all([
      this.getSales(desde, hasta),
      this.finance.getIngresos({ from: desde, to: hasta }),
      this.finance.getGastos({ from: desde, to: hasta }),
    ]);
    return this.excel.buildReportesWorkbook({ ventas, ingresos: ingresosRes.data, egresos: egresosRes.data });
  }

  async getTopProducts(from?: Date, to?: Date, limit = 10) {
    // Sin este filtro, ventas canceladas o aún no pagadas (PENDIENTE) inflaban
    // el ranking de "productos más vendidos" — igual que dashboard.service.ts.
    const where: any = {
      venta: {
        estado: { notIn: ['CANCELADO', 'PENDIENTE'] },
        ...((from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
      },
    };
    const grouped = await this.prisma.ventaDetalle.groupBy({
      by: ['itemId'], where, _sum: { cantidad: true, precioVendido: true },
      orderBy: { _sum: { cantidad: 'desc' } }, take: limit,
    });
    return Promise.all(grouped.map(async (g) => {
      const item = await this.prisma.productoItem.findUnique({ where: { id: g.itemId }, include: { producto: true } });
      return { item, unidades: g._sum.cantidad, ingresos: Number(g._sum.precioVendido ?? 0) };
    }));
  }

  async getSalesByLocation(from?: Date, to?: Date) {
    const grouped = await this.prisma.venta.groupBy({
      by: ['ubicacionId'],
      where: {
        estado: { notIn: ['CANCELADO', 'PENDIENTE'] },
        ...(from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } },
      },
      _sum: { total: true }, _count: true,
    });
    return Promise.all(grouped.map(async (g) => {
      const ubicacion = g.ubicacionId ? await this.prisma.ubicacion.findUnique({ where: { id: g.ubicacionId } }) : null;
      return { ubicacionId: g.ubicacionId, nombre: ubicacion?.nombre ?? 'Online', total: Number(g._sum.total ?? 0), cantidad: g._count };
    }));
  }

  async getSalesByChannel(from?: Date, to?: Date) {
    const grouped = await this.prisma.venta.groupBy({
      by: ['canal'],
      where: {
        estado: { notIn: ['CANCELADO', 'PENDIENTE'] },
        ...(from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lte: to }) } },
      },
      _sum: { total: true }, _count: true,
    });
    const LABEL: Record<string, string> = { ONLINE: 'Online', TIENDA: 'Tienda', EVENTO: 'Evento' };
    return grouped
      .map((g) => ({ canal: g.canal, nombre: LABEL[g.canal] ?? g.canal, total: Number(g._sum.total ?? 0), cantidad: g._count }))
      .sort((a, b) => b.total - a.total);
  }

  async getFinancialChart(from: Date, to: Date) {
    const MAX_DIAS = 180;
    const dias: { dStart: Date; dEnd: Date }[] = [];
    const cur = new Date(from); cur.setHours(0, 0, 0, 0);
    const end = new Date(to); end.setHours(23, 59, 59, 999);
    while (cur <= end) {
      // Antes no había ningún límite acá: con un rango grande esto disparaba
      // miles de queries SECUENCIALES (un await por día dentro del while) y
      // podía colgar la petición. Se corta con un error claro y, dentro del
      // límite, los días se consultan en paralelo en vez de uno por uno.
      if (dias.length >= MAX_DIAS) {
        throw new BadRequestException(`El rango elegido supera los ${MAX_DIAS} días permitidos para el gráfico financiero — elige un rango más corto`);
      }
      const dStart = new Date(cur);
      const dEnd = new Date(cur); dEnd.setDate(dEnd.getDate() + 1);
      dias.push({ dStart, dEnd });
      cur.setDate(cur.getDate() + 1);
    }

    return Promise.all(
      dias.map(async ({ dStart, dEnd }) => {
        const [v, g, im] = await Promise.all([
          this.prisma.venta.aggregate({
            where: { createdAt: { gte: dStart, lt: dEnd }, estado: { notIn: ['CANCELADO', 'PENDIENTE'] } },
            _sum: { total: true }, _count: true,
          }),
          this.prisma.gasto.aggregate({
            where: { fecha: { gte: dStart, lt: dEnd } },
            _sum: { monto: true },
          }),
          this.prisma.ingreso.aggregate({
            where: { fecha: { gte: dStart, lt: dEnd } },
            _sum: { monto: true },
          }),
        ]);
        return {
          fecha: dStart.toISOString().split('T')[0],
          ingresos: Number(v._sum.total ?? 0) + Number(im._sum.monto ?? 0),
          egresos: Number(g._sum.monto ?? 0),
          cantidad: v._count,
        };
      }),
    );
  }

  async getExpensesByCategory(from: Date, to: Date) {
    const grouped = await this.prisma.gasto.groupBy({
      by: ['categoria'],
      where: { fecha: { gte: from, lte: to } },
      _sum: { monto: true }, _count: true,
    });
    return grouped.map((g) => ({ categoria: g.categoria ?? 'Sin categoría', monto: Number(g._sum.monto ?? 0), cantidad: g._count }))
      .sort((a, b) => b.monto - a.monto);
  }

  async getSummary(from: Date, to: Date) {
    const [v, g, im] = await Promise.all([
      this.prisma.venta.aggregate({
        where: { createdAt: { gte: from, lte: to }, estado: { notIn: ['CANCELADO', 'PENDIENTE'] } },
        _sum: { total: true }, _count: true,
      }),
      this.prisma.gasto.aggregate({
        where: { fecha: { gte: from, lte: to } },
        _sum: { monto: true }, _count: true,
      }),
      this.prisma.ingreso.aggregate({
        where: { fecha: { gte: from, lte: to } },
        _sum: { monto: true },
      }),
    ]);
    const ventasTotal = Number(v._sum.total ?? 0);
    const ingresos = ventasTotal + Number(im._sum.monto ?? 0);
    const egresos = Number(g._sum.monto ?? 0);
    return {
      ingresos, egresos, gananciaNeta: ingresos - egresos,
      ventasCantidad: v._count, gastosCantidad: g._count,
      // Solo sobre ventas (no sobre ingresos totales, que también suman
      // ingresos manuales) — si no, cualquier ingreso manual infla el ticket
      // promedio sin que haya habido más ventas.
      ticketPromedio: v._count > 0 ? ventasTotal / v._count : 0,
      margenPorcentaje: ingresos > 0 ? ((ingresos - egresos) / ingresos) * 100 : 0,
    };
  }
}
