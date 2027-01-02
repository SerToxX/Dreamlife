import { Controller, Get, Post, Put, Delete, Body, Param, Query, ParseIntPipe, UseGuards, UseInterceptors, UploadedFile } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { ApiTags, ApiBearerAuth, ApiConsumes } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { ProductsService } from './products.service';
import { CreateProductDto } from './dto/create-product.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { CreateItemDto } from './dto/create-item.dto';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RolesGuard } from '../../common/guards/roles.guard';

@ApiTags('Products')
@ApiBearerAuth()
@Controller('products')
export class ProductsController {
  constructor(private productsService: ProductsService) {}

  @Public() @Get()
  findAll(
    @Query('page') page?: number,
    @Query('limit') limit?: number,
    @Query('search') search?: string,
    @Query('categoriaId') categoriaId?: string,
    @Query('destacado') destacado?: boolean,
    @Query('minPrecio') minPrecio?: number,
    @Query('maxPrecio') maxPrecio?: number,
  ) {
    return this.productsService.findAll({ page, limit, search, categoriaId, destacado, minPrecio, maxPrecio });
  }

  @Public() @Get('featured')
  getFeatured() { return this.productsService.getFeatured(); }

  @Public() @Get('stats/public')
  getPublicStats() { return this.productsService.getPublicStats(); }

  @Public() @Get('price-range')
  getPriceRange() { return this.productsService.getPriceRange(); }

  @Get('items/search')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  searchItems(@Query('search') search?: string) { return this.productsService.searchItems(search); }

  @Public() @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) { return this.productsService.findOne(id); }

  @Post()
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  create(@Body() dto: CreateProductDto) { return this.productsService.create(dto); }

  // Sube una imagen (JPG/PNG/WEBP/GIF, máx. 200MB), la convierte a .webp y
  // devuelve su URL — el frontend la manda después como `imagen` en
  // create/update, exactamente igual que si fuera una URL externa pegada a mano.
  @Post('upload-image')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 200 * 1024 * 1024 } }))
  uploadImage(@UploadedFile() file?: Express.Multer.File) {
    return this.productsService.uploadImage(file);
  }

  @Post(':id/items')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  createItem(@Param('id', ParseIntPipe) id: number, @Body() body: CreateItemDto) {
    return this.productsService.createItem(id, body);
  }

  // Galería propia de una variante (ej. una foto por cada color) — separada
  // de la imagen de portada del producto, que se sigue manejando con
  // `imagen` en create/update.
  @Post('items/:itemId/images')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  addItemImage(@Param('itemId', ParseIntPipe) itemId: number, @Body('url') url: string) {
    return this.productsService.addItemImage(itemId, url);
  }

  @Delete('items/:itemId/images/:imageId')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  removeItemImage(@Param('itemId', ParseIntPipe) itemId: number, @Param('imageId', ParseIntPipe) imageId: number) {
    return this.productsService.removeItemImage(itemId, imageId);
  }

  @Put(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProductDto) {
    return this.productsService.update(id, dto);
  }

  @Delete(':id')
  @UseGuards(AuthGuard('jwt'), RolesGuard) @Roles('admin', 'worker')
  remove(@Param('id', ParseIntPipe) id: number) { return this.productsService.remove(id); }
}
