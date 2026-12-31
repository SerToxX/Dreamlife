// Se ejecuta ANTES de importar cualquier módulo de Nest (ver "setupFiles" en
// jest-integration.json) — varios módulos leen estas variables al momento de
// evaluarse el decorador @Module (ej. JwtModule.register en auth.module.ts),
// así que tienen que existir antes de ese import, no alcanza con setearlas
// dentro de un test.
import * as os from 'os';
import * as path from 'path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'integration-test-jwt-secret';
process.env.JWT_REFRESH_SECRET = 'integration-test-jwt-refresh-secret';
process.env.JWT_EXPIRES_IN = '15m';
process.env.JWT_REFRESH_EXPIRES_IN = '7d';
process.env.THROTTLE_LIMIT = '100000';
process.env.THROTTLE_TTL = '60000';
// BackupService crea este directorio en su constructor si no existe —
// apuntarlo a un temp real evita que intente tocar "/app/backups" en Windows.
process.env.BACKUP_DIR = path.join(os.tmpdir(), 'dreamlife-integration-backups');
