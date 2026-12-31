import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsPositive } from 'class-validator';

export class TransferStockDto {
  @ApiProperty()
  @IsInt()
  itemId: number;

  @ApiProperty()
  @IsInt()
  origenId: number;

  @ApiProperty()
  @IsInt()
  destinoId: number;

  @ApiProperty()
  @IsInt()
  @IsPositive()
  cantidad: number;
}
