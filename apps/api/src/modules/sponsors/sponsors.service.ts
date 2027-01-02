import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';

@Injectable()
export class SponsorsService {
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway) {}

  findPublic() {
    return this.prisma.auspiciador.findMany({
      where: { activo: true },
      orderBy: [{ orden: 'asc' }, { id: 'asc' }],
    });
  }

  findAllAdmin() {
    return this.prisma.auspiciador.findMany({ orderBy: [{ orden: 'asc' }, { id: 'asc' }] });
  }

  private validar(data: { nombre?: string; logoUrl?: string }, { partial }: { partial: boolean }) {
    if (!partial || data.nombre !== undefined) {
      if (!data.nombre?.trim()) throw new BadRequestException('El nombre es obligatorio');
    }
    if (!partial || data.logoUrl !== undefined) {
      if (!data.logoUrl?.trim()) throw new BadRequestException('El logo es obligatorio');
    }
  }

  async create(data: { nombre: string; logoUrl: string; url?: string; activo?: boolean; orden?: number }) {
    this.validar(data, { partial: false });
    const sponsor = await this.prisma.auspiciador.create({
      data: {
        nombre: data.nombre.trim(),
        logoUrl: data.logoUrl.trim(),
        url: data.url?.trim() || null,
        activo: data.activo ?? true,
        orden: data.orden ?? 0,
      },
    });
    this.gateway.emitSync('auspiciadores');
    this.gateway.emitPublicSync('auspiciadores');
    return sponsor;
  }

  async update(id: number, data: { nombre?: string; logoUrl?: string; url?: string; activo?: boolean; orden?: number }) {
    const existente = await this.prisma.auspiciador.findUnique({ where: { id } });
    if (!existente) throw new NotFoundException('Auspiciador no encontrado');
    this.validar(data, { partial: true });

    const updated = await this.prisma.auspiciador.update({
      where: { id },
      data: {
        nombre: data.nombre?.trim(),
        logoUrl: data.logoUrl?.trim(),
        url: data.url !== undefined ? (data.url?.trim() || null) : undefined,
        activo: data.activo,
        orden: data.orden,
      },
    });
    this.gateway.emitSync('auspiciadores', { id });
    this.gateway.emitPublicSync('auspiciadores', { id });
    return updated;
  }

  async remove(id: number) {
    const existente = await this.prisma.auspiciador.findUnique({ where: { id } });
    if (!existente) throw new NotFoundException('Auspiciador no encontrado');
    const deleted = await this.prisma.auspiciador.delete({ where: { id } });
    this.gateway.emitSync('auspiciadores', { id });
    this.gateway.emitPublicSync('auspiciadores', { id });
    return deleted;
  }
}
