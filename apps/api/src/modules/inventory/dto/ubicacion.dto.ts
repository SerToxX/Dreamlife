import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

const TIPOS_UBICACION = ['taller', 'almacen', 'tienda', 'evento', 'online'];

export class CreateUbicacionDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  nombre: string;

  @ApiProperty({ required: false, enum: TIPOS_UBICACION })
  @IsOptional()
  @IsIn(TIPOS_UBICACION)
  tipo?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  ciudad?: string;
}

export class UpdateUbicacionDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  @MinLength(1)
  nombre?: string;

  @ApiProperty({ required: false, enum: TIPOS_UBICACION })
  @IsOptional()
  @IsIn(TIPOS_UBICACION)
  tipo?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  ciudad?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsBoolean()
  activa?: boolean;
}
