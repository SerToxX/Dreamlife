import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Min } from 'class-validator';

export class AdjustStockDto {
  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  stockId?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  itemId?: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsInt()
  ubicacionId?: number;

  @ApiProperty({ enum: ['ENTRADA', 'SALIDA', 'AJUSTE'] })
  @IsIn(['ENTRADA', 'SALIDA', 'AJUSTE'])
  tipo: 'ENTRADA' | 'SALIDA' | 'AJUSTE';

  @ApiProperty()
  @IsInt()
  @Min(0)
  cantidad: number;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsString()
  motivo?: string;
}
