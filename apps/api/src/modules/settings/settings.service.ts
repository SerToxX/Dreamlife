import { Injectable, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

// Fila única con id fijo = 1: no hay múltiples configuraciones, solo el
// estado global del sitio.
const CONFIG_ID = 1;

const EFECTOS_VALIDOS = ['ninguno', 'marquee', 'parpadeo', 'degradado'];

@Injectable()
export class SettingsService {
  constructor(private prisma: PrismaService) {}

  async getMaintenance() {
    const config = await this.prisma.configuracionSistema.findUnique({ where: { id: CONFIG_ID } });
    return {
      activo: config?.mantenimientoActivo ?? false,
      mensaje: config?.mantenimientoMensaje ?? null,
    };
  }

  async setMaintenance(activo: boolean, mensaje?: string) {
    const config = await this.prisma.configuracionSistema.upsert({
      where: { id: CONFIG_ID },
      create: { id: CONFIG_ID, mantenimientoActivo: activo, mantenimientoMensaje: mensaje ?? null },
      update: { mantenimientoActivo: activo, mantenimientoMensaje: mensaje ?? null },
    });
    return {
      activo: config.mantenimientoActivo,
      mensaje: config.mantenimientoMensaje,
    };
  }

  // Configuración completa (admin) de la barra de anuncio del navbar.
  async getAnuncioBarra() {
    const config = await this.prisma.anuncioBarra.findUnique({ where: { id: CONFIG_ID }, include: { oferta: true } });
    return (
      config ?? {
        id: CONFIG_ID, activo: false, texto: '', efecto: 'ninguno',
        fechaInicio: null, fechaFin: null, ofertaId: null, oferta: null,
      }
    );
  }

  async setAnuncioBarra(dto: { activo: boolean; texto: string; efecto?: string; ofertaId?: number | null; fechaInicio?: string | null; fechaFin?: string | null }) {
    if (typeof dto?.activo !== 'boolean') throw new BadRequestException('El campo "activo" es obligatorio y debe ser booleano');
    if (!dto.texto?.trim()) throw new BadRequestException('El texto de la barra es obligatorio');
    const efecto = dto.efecto ?? 'ninguno';
    if (!EFECTOS_VALIDOS.includes(efecto)) throw new BadRequestException(`Efecto inválido (usa: ${EFECTOS_VALIDOS.join(', ')})`);

    let ofertaId: number | null = null;
    if (dto.ofertaId != null) {
      const oferta = await this.prisma.oferta.findUnique({ where: { id: Number(dto.ofertaId) } });
      if (!oferta) throw new BadRequestException('La campaña seleccionada no existe');
      ofertaId = oferta.id;
    }

    // Si está enlazada a una campaña, esa campaña es la que decide la
    // vigencia — las fechas propias no tienen sentido y se limpian para no
    // dejar datos viejos confundiendo al admin la próxima vez que edite.
    const fechaInicio = ofertaId ? null : dto.fechaInicio ? new Date(dto.fechaInicio) : null;
    const fechaFin = ofertaId ? null : dto.fechaFin ? new Date(dto.fechaFin) : null;
    if (fechaInicio && fechaFin && fechaInicio > fechaFin) {
      throw new BadRequestException('La fecha de inicio no puede ser posterior a la fecha de fin');
    }

    const data = { activo: dto.activo, texto: dto.texto.trim(), efecto, ofertaId, fechaInicio, fechaFin };
    const config = await this.prisma.anuncioBarra.upsert({
      where: { id: CONFIG_ID },
      create: { id: CONFIG_ID, ...data },
      update: data,
      include: { oferta: true },
    });
    return config;
  }

  // Lo consume el navbar público: solo lo mínimo para pintar la barra (o
  // nada, si no corresponde mostrarla ahora mismo) — nunca expone si hay
  // una campaña enlazada ni las fechas configuradas.
  async getAnuncioBarraPublic() {
    const config = await this.prisma.anuncioBarra.findUnique({ where: { id: CONFIG_ID }, include: { oferta: true } });
    if (!config || !config.activo) return { visible: false };

    const ahora = new Date();
    if (config.ofertaId) {
      const vigente = !!config.oferta?.activa && config.oferta.fechaInicio <= ahora && ahora <= config.oferta.fechaFin;
      if (!vigente) return { visible: false };
    } else {
      if (config.fechaInicio && ahora < config.fechaInicio) return { visible: false };
      if (config.fechaFin && ahora > config.fechaFin) return { visible: false };
    }

    return { visible: true, texto: config.texto, efecto: config.efecto };
  }
}
