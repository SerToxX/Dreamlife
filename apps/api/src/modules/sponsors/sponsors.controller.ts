import { Controller, Get, Post, Put, Delete, Body, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { ApiTags, ApiBearerAuth } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { SponsorsService } from './sponsors.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';

@ApiTags('Sponsors')
@ApiBearerAuth()
@Controller('sponsors')
export class SponsorsController {
  constructor(private service: SponsorsService) {}

  // Home pública: solo auspiciadores activos, para el carrusel.
  @Public() @Get()
  findPublic() { return this.service.findPublic(); }

  // Panel admin: incluye inactivos para poder reactivarlos/editarlos.
  @Get('admin')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin')
  findAllAdmin() { return this.service.findAllAdmin(); }

  @Post()
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin')
  create(@Body() body: any) { return this.service.create(body); }

  @Put(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin')
  update(@Param('id', ParseIntPipe) id: number, @Body() body: any) { return this.service.update(id, body); }

  @Delete(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin')
  remove(@Param('id', ParseIntPipe) id: number) { return this.service.remove(id); }
}
