import { NotFoundException, BadRequestException } from '@nestjs/common';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn().mockReturnValue(true),
  mkdirSync: jest.fn(),
  createWriteStream: jest.fn(),
  statSync: jest.fn(),
}));
jest.mock('fs/promises', () => ({
  ...jest.requireActual('fs/promises'),
  unlink: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('child_process', () => ({ ...jest.requireActual('child_process'), spawn: jest.fn() }));
jest.mock('zlib', () => ({ ...jest.requireActual('zlib'), createGzip: jest.fn() }));

import { existsSync, createWriteStream, mkdirSync } from 'fs';
import { unlink } from 'fs/promises';
import { spawn } from 'child_process';
import { createGzip } from 'zlib';
import { EventEmitter } from 'events';
import { BackupService } from './backup.service';

describe('BackupService', () => {
  let service: BackupService;
  let prisma: any;
  const originalDbUrl = process.env.DATABASE_URL;
  const originalBackupDir = process.env.BACKUP_DIR;

  beforeEach(() => {
    jest.clearAllMocks();
    (existsSync as jest.Mock).mockReturnValue(true);
    process.env.DATABASE_URL = 'mysql://user:pass@localhost:3306/dream_life';
    process.env.BACKUP_DIR = '/app/backups';
    prisma = { backup: { create: jest.fn(), findMany: jest.fn(), findUnique: jest.fn(), delete: jest.fn() } };
    service = new BackupService(prisma);
  });

  afterAll(() => {
    process.env.DATABASE_URL = originalDbUrl;
    process.env.BACKUP_DIR = originalBackupDir;
  });

  it('crea el directorio de backups si no existe todavía', () => {
    (existsSync as jest.Mock).mockReturnValue(false);
    new BackupService(prisma);
    expect(mkdirSync).toHaveBeenCalled();
  });

  it('create() rechaza de inmediato si no hay DATABASE_URL configurada (antes de tocar disco o spawnear mysqldump)', async () => {
    delete process.env.DATABASE_URL;
    await expect(service.create(1)).rejects.toThrow(BadRequestException);
    expect(spawn).not.toHaveBeenCalled();
  });

  it('create() borra el .sql.gz parcial si mysqldump termina con error, en vez de dejarlo huérfano', async () => {
    const dump = new EventEmitter() as any;
    dump.stderr = new EventEmitter();
    dump.stdout = { pipe: jest.fn().mockReturnValue({ pipe: jest.fn() }) };
    (spawn as jest.Mock).mockReturnValue(dump);
    (createGzip as jest.Mock).mockReturnValue({});
    const out = new EventEmitter() as any;
    (createWriteStream as jest.Mock).mockReturnValue(out);

    const promise = service.create(1);
    dump.stderr.emit('data', 'Access denied');
    dump.emit('close', 1);

    await expect(promise).rejects.toThrow('Access denied');
    expect(unlink).toHaveBeenCalledWith(expect.stringContaining('.sql.gz'));
    expect(prisma.backup.create).not.toHaveBeenCalled();
  });

  describe('list', () => {
    it('ordena los backups del más reciente al más antiguo', () => {
      service.list();
      expect(prisma.backup.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ orderBy: { createdAt: 'desc' } }),
      );
    });
  });

  describe('getFilePath', () => {
    it('lanza NotFoundException si el backup no existe en la BD', async () => {
      prisma.backup.findUnique.mockResolvedValue(null);
      await expect(service.getFilePath(1)).rejects.toThrow(NotFoundException);
    });

    it('rechaza con BadRequestException si el nombre de archivo intenta escapar de BACKUP_DIR (path traversal)', async () => {
      prisma.backup.findUnique.mockResolvedValue({ id: 1, archivo: '../../etc/passwd' });
      await expect(service.getFilePath(1)).rejects.toThrow(BadRequestException);
    });

    it('lanza NotFoundException si el archivo ya no existe en disco', async () => {
      prisma.backup.findUnique.mockResolvedValue({ id: 1, archivo: 'backup-x.sql.gz' });
      (existsSync as jest.Mock).mockReturnValue(false);
      await expect(service.getFilePath(1)).rejects.toThrow(NotFoundException);
    });

    it('devuelve la ruta y el nombre cuando todo es válido', async () => {
      prisma.backup.findUnique.mockResolvedValue({ id: 1, archivo: 'backup-x.sql.gz' });
      (existsSync as jest.Mock).mockReturnValue(true);
      const result = await service.getFilePath(1);
      expect(result.filename).toBe('backup-x.sql.gz');
      expect(result.filepath).toContain('backup-x.sql.gz');
    });
  });

  describe('delete', () => {
    it('lanza NotFoundException si el backup no existe', async () => {
      prisma.backup.findUnique.mockResolvedValue(null);
      await expect(service.delete(1)).rejects.toThrow(NotFoundException);
    });

    it('borra el archivo físico y el registro de la BD cuando el archivo existe', async () => {
      prisma.backup.findUnique.mockResolvedValue({ id: 1, archivo: 'backup-x.sql.gz' });
      (existsSync as jest.Mock).mockReturnValue(true);
      prisma.backup.delete.mockResolvedValue({ id: 1 });

      const result = await service.delete(1);

      expect(unlink).toHaveBeenCalled();
      expect(prisma.backup.delete).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(result).toEqual({ message: 'Backup eliminado' });
    });

    it('borra solo el registro de la BD (sin tocar disco) si el archivo ya no existe físicamente', async () => {
      prisma.backup.findUnique.mockResolvedValue({ id: 1, archivo: 'backup-x.sql.gz' });
      (existsSync as jest.Mock).mockReturnValue(false);
      prisma.backup.delete.mockResolvedValue({ id: 1 });

      await service.delete(1);

      expect(unlink).not.toHaveBeenCalled();
      expect(prisma.backup.delete).toHaveBeenCalled();
    });
  });
});
