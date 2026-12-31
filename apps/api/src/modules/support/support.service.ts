import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { MailService } from '../../common/mail/mail.service';
import { PdfService } from '../../common/pdf/pdf.service';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// DNI y RUC peruanos son siempre numéricos (8 y 11 dígitos); CE y
// Pasaporte sí pueden traer letras, así que esos no se validan aquí.
const DOC_NUMERICO: Record<string, number> = { DNI: 8, RUC: 11 };

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(private prisma: PrismaService, private mail: MailService, private pdf: PdfService) {}

  // Libro de reclamaciones — campos exigidos por el Código de Protección y
  // Defensa del Consumidor (Ley 29571) y su reglamento (D.S. 011-2011-PCM)
  // para la Hoja de Reclamación: identificación del consumidor (con domicilio
  // y documento), identificación del bien contratado, detalle de los hechos
  // y el pedido concreto del consumidor (distinto de la descripción).
  async createReclamacion(body: any) {
    if (!body?.nombre?.trim()) throw new BadRequestException('El nombre es obligatorio');
    if (!body?.documento?.trim()) throw new BadRequestException('El documento de identidad es obligatorio');
    if (!body?.correo?.trim()) throw new BadRequestException('El correo es obligatorio');
    if (!EMAIL_RE.test(body.correo.trim())) throw new BadRequestException('El correo no tiene un formato válido');
    if (!body?.direccion?.trim()) throw new BadRequestException('El domicilio es obligatorio');
    if (!body?.descripcion?.trim()) throw new BadRequestException('El detalle de los hechos es obligatorio');
    if (!body?.pedido?.trim()) throw new BadRequestException('El pedido del consumidor es obligatorio');
    if (body?.menorEdad && !body?.apoderadoNombre?.trim()) throw new BadRequestException('Si el reclamante es menor de edad, se requiere el nombre del apoderado');

    const tipoDoc = body.tipoDocumento ?? 'DNI';
    const digitos = DOC_NUMERICO[tipoDoc];
    if (digitos && !new RegExp(`^\\d{${digitos}}$`).test(body.documento.trim())) {
      throw new BadRequestException(`El ${tipoDoc} debe tener exactamente ${digitos} dígitos numéricos`);
    }
    if (body?.telefono?.trim() && !/^[\d\s+]+$/.test(body.telefono.trim())) {
      throw new BadRequestException('El teléfono solo puede contener números');
    }

    const reclamacion = await this.prisma.reclamacion.create({
      data: {
        tipo: body.tipo === 'QUEJA' ? 'QUEJA' : 'RECLAMO',
        nombre: body.nombre.trim(),
        tipoDocumento: tipoDoc,
        documento: body.documento.trim(),
        correo: body.correo.trim(),
        telefono: body.telefono?.trim() || null,
        direccion: body.direccion.trim(),
        menorEdad: !!body.menorEdad,
        apoderadoNombre: body.menorEdad ? body.apoderadoNombre?.trim() || null : null,
        apoderadoDocumento: body.menorEdad ? body.apoderadoDocumento?.trim() || null : null,
        detalleBien: body.detalleBien?.trim() || null,
        monto: body.monto != null && body.monto !== '' ? Number(body.monto) : null,
        descripcion: body.descripcion.trim(),
        pedido: body.pedido.trim(),
      },
    });

    const codigo = `${reclamacion.tipo}-${String(reclamacion.id).padStart(6, '0')}`;
    const mailData = {
      tipo: reclamacion.tipo,
      nombre: reclamacion.nombre,
      tipoDocumento: reclamacion.tipoDocumento,
      documento: reclamacion.documento,
      correo: reclamacion.correo,
      telefono: reclamacion.telefono,
      direccion: reclamacion.direccion,
      detalleBien: reclamacion.detalleBien,
      monto: reclamacion.monto,
      descripcion: reclamacion.descripcion,
      pedido: reclamacion.pedido,
    };

    // Ley 29571 / D.S. 011-2011-PCM: el consumidor debe recibir copia de su
    // hoja de reclamación, y la empresa debe conservar la suya. El PDF también
    // se guarda en la BD (no en el filesystem del contenedor) para que quede
    // disponible en el panel admin y sobreviva a los redeploys.
    // Sin este .catch(), un fallo acá (generar el PDF o enviar cualquiera de
    // los dos correos) quedaba como una promesa rechazada sin manejar: nadie
    // se enteraba de que la constancia legal al consumidor nunca se mandó.
    this.pdf.generateReclamacionPdf({ ...mailData, codigo, fecha: reclamacion.createdAt }).then((pdf) => {
      this.prisma.reclamacion.update({ where: { id: reclamacion.id }, data: { pdf } }).catch((e) =>
        this.logger.error(`No se pudo guardar el PDF de la reclamación ${reclamacion.id}: ${e}`),
      );
      return Promise.all([
        this.mail.sendReclamacionNotification(mailData, pdf),
        this.mail.sendReclamacionConstancia(mailData, pdf, codigo),
      ]);
    }).catch((e) =>
      this.logger.error(`Falló el PDF/envío de correos de la reclamación ${reclamacion.id} (codigo ${codigo}): ${e}`),
    );

    return { ...reclamacion, codigo };
  }

  listReclamaciones() {
    // Sin el campo `pdf` (puede pesar cientos de KB por fila) — la lista del
    // panel admin no lo necesita, solo la descarga individual. `omit` de
    // Prisma no está habilitado en este cliente, así que se hace con `select`.
    return this.prisma.reclamacion.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true, tipo: true, nombre: true, tipoDocumento: true, documento: true, correo: true,
        telefono: true, direccion: true, menorEdad: true, apoderadoNombre: true, apoderadoDocumento: true,
        detalleBien: true, monto: true, descripcion: true, pedido: true, estado: true, respuesta: true,
        createdAt: true, updatedAt: true,
      },
    });
  }

  async getReclamacionPdf(id: number) {
    const r = await this.prisma.reclamacion.findUnique({ where: { id }, select: { pdf: true, tipo: true } });
    if (!r?.pdf) return null;
    return { buffer: r.pdf, filename: `reclamo-${String(id).padStart(6, '0')}.pdf` };
  }

  updateReclamacion(id: number, data: any) {
    return this.prisma.reclamacion.update({ where: { id }, data });
  }

  // Contacto
  async createContacto(data: any) {
    if (!data?.nombre?.trim()) throw new BadRequestException('El nombre es obligatorio');
    if (!data?.correo?.trim()) throw new BadRequestException('El correo es obligatorio');
    if (!EMAIL_RE.test(data.correo.trim())) throw new BadRequestException('El correo no tiene un formato válido');
    if (!data?.mensaje?.trim()) throw new BadRequestException('El mensaje es obligatorio');
    if (data?.telefono?.trim() && !/^[\d\s+]+$/.test(data.telefono.trim())) {
      throw new BadRequestException('El teléfono solo puede contener números');
    }

    const contacto = await this.prisma.contacto.create({ data });
    const codigo = `CONTACTO-${String(contacto.id).padStart(6, '0')}`;
    const mailData = {
      nombre: contacto.nombre,
      correo: contacto.correo,
      telefono: contacto.telefono,
      asunto: contacto.asunto,
      mensaje: contacto.mensaje,
    };

    this.pdf.generateContactoPdf({ ...mailData, codigo, fecha: contacto.createdAt }).then((pdf) => {
      this.prisma.contacto.update({ where: { id: contacto.id }, data: { pdf } }).catch((e) =>
        this.logger.error(`No se pudo guardar el PDF del contacto ${contacto.id}: ${e}`),
      );
      return Promise.all([
        this.mail.sendContactoNotification(mailData, pdf),
        this.mail.sendContactoConstancia(mailData, pdf, codigo),
      ]);
    }).catch((e) =>
      this.logger.error(`Falló el PDF/envío de correos del contacto ${contacto.id} (codigo ${codigo}): ${e}`),
    );

    return { ...contacto, codigo };
  }

  listContactos() {
    return this.prisma.contacto.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, nombre: true, correo: true, telefono: true, asunto: true, mensaje: true, leido: true, createdAt: true },
    });
  }

  async getContactoPdf(id: number) {
    const c = await this.prisma.contacto.findUnique({ where: { id }, select: { pdf: true } });
    if (!c?.pdf) return null;
    return { buffer: c.pdf, filename: `contacto-${String(id).padStart(6, '0')}.pdf` };
  }

  marcarLeido(id: number) {
    return this.prisma.contacto.update({ where: { id }, data: { leido: true } });
  }

  // Genera el PDF de registros creados ANTES de que existiera esta función
  // (pdf IS NULL). No reenvía correos — es solo para llenar el archivo del
  // panel admin con lo histórico.
  async backfillPdfs() {
    const [reclamos, contactos] = await Promise.all([
      this.prisma.reclamacion.findMany({ where: { pdf: null } }),
      this.prisma.contacto.findMany({ where: { pdf: null } }),
    ]);

    let generados = 0;
    for (const r of reclamos) {
      const codigo = `${r.tipo}-${String(r.id).padStart(6, '0')}`;
      const pdf = await this.pdf.generateReclamacionPdf({ ...r, codigo, fecha: r.createdAt });
      await this.prisma.reclamacion.update({ where: { id: r.id }, data: { pdf } });
      generados++;
    }
    for (const c of contactos) {
      const codigo = `CONTACTO-${String(c.id).padStart(6, '0')}`;
      const pdf = await this.pdf.generateContactoPdf({ ...c, codigo, fecha: c.createdAt });
      await this.prisma.contacto.update({ where: { id: c.id }, data: { pdf } });
      generados++;
    }

    return { generados, reclamos: reclamos.length, contactos: contactos.length };
  }
}
