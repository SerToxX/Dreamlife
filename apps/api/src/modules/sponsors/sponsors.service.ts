import { Injectable, NotFoundException, BadRequestException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationsGateway } from '../notifications/notifications.gateway';

// Marcas de ejemplo con las que arranca la home (editables/reemplazables luego
// desde el panel admin). Se siembran solo si la tabla está vacía, igual que
// las zonas de envío, para que el carrusel no se vea vacío desde el primer deploy.
const SPONSORS_SEMILLA = [
  { nombre: 'Crunchyroll', logoUrl: 'https://placehold.co/200x80/F47521/FFFFFF?text=CRUNCHYROLL&font=montserrat', orden: 1 },
  { nombre: 'Bandai Namco', logoUrl: 'https://placehold.co/200x80/CC0000/FFFFFF?text=BANDAI&font=montserrat', orden: 2 },
  { nombre: 'Studio Ghibli', logoUrl: 'https://placehold.co/200x80/2C3E50/FFFFFF?text=GHIBLI&font=montserrat', orden: 3 },
  { nombre: 'Anime Expo', logoUrl: 'https://placehold.co/200x80/000000/FFFFFF?text=ANIME+EXPO&font=montserrat', orden: 4 },
  { nombre: 'Funimation', logoUrl: 'https://placehold.co/200x80/4B0082/FFFFFF?text=FUNIMATION&font=montserrat', orden: 5 },
  { nombre: 'Kodansha', logoUrl: 'https://placehold.co/200x80/1F2937/FFFFFF?text=KODANSHA&font=montserrat', orden: 6 },
] as const;

@Injectable()
export class SponsorsService implements OnModuleInit {
  constructor(private prisma: PrismaService, private gateway: NotificationsGateway) {}

  async onModuleInit() {
    const count = await this.prisma.auspiciador.count();
    if (count > 0) return;
    await this.prisma.auspiciador.createMany({ data: SPONSORS_SEMILLA.map((s) => ({ ...s })) });
  }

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
