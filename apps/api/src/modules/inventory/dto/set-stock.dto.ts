import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';

export class SetStockDto {
  @ApiProperty()
  @IsInt()
  itemId: number;

  @ApiProperty()
  @IsInt()
  ubicacionId: number;

  @ApiProperty()
  @IsInt()
  @Min(0)
  cantidad: number;
}
