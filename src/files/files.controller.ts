import {
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Req,
  Res,
  BadRequestException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import type { Request, Response } from 'express';
import { firstValueFrom } from 'rxjs';
import { FILE_SERVICE } from 'src/config/file-service';
import { ESTUDIANTE_SERVICE } from 'src/config/service';

const ALLOWED_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

@Controller('files')
export class FilesController {
  constructor(
    @Inject(FILE_SERVICE) private readonly fileClient: ClientProxy,
    @Inject(ESTUDIANTE_SERVICE) private readonly estudianteClient: ClientProxy,
  ) {}

  // Sube o reemplaza el avatar de un estudiante
  @Post('avatar/:estudianteId')
  async uploadAvatar(
    @Param('estudianteId', ParseIntPipe) estudianteId: number,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const chunks: Buffer[] = [];
    let totalSize = 0;

    await new Promise<void>((resolve, reject) => {
      req.on('data', (chunk: Buffer) => {
        totalSize += chunk.length;
        if (totalSize > MAX_SIZE_BYTES) {
          reject(new BadRequestException('El archivo supera el tamaño máximo permitido de 5 MB'));
          return;
        }
        chunks.push(chunk);
      });
      req.on('end', resolve);
      req.on('error', reject);
    });

    const rawBody = Buffer.concat(chunks);
    const contentType = req.headers['content-type'] ?? '';
    const mime = contentType.split(';')[0].trim();

    if (!ALLOWED_MIMES.includes(mime)) {
      throw new UnsupportedMediaTypeException(
        `Tipo de archivo no permitido. Formatos aceptados: ${ALLOWED_MIMES.join(', ')}`,
      );
    }

    const originalName = (req.headers['x-file-name'] as string) || `avatar_${estudianteId}`;

    const result = await firstValueFrom(
      this.fileClient.send(
        { cmd: 'upload_avatar' },
        {
          model_id: estudianteId,
          mime,
          original_name: originalName,
          buffer: Array.from(rawBody),
        },
      ),
    );

    // Guardar la ruta del avatar en el registro del estudiante
    if (result?.data?.file_name) {
      await firstValueFrom(
        this.estudianteClient.send(
          { cmd: 'update_student' },
          { id: estudianteId, estudianteDto: { avatar: result.data.file_name } },
        ),
      ).catch(() => {});
    }

    return res.json(result);
  }

  // Devuelve el avatar de un estudiante como imagen binaria
  @Get('avatar/:estudianteId')
  async getAvatar(
    @Param('estudianteId', ParseIntPipe) estudianteId: number,
    @Res() res: Response,
  ) {
    const result = await firstValueFrom(
      this.fileClient.send({ cmd: 'get_avatar' }, estudianteId),
    );

    if (!result) {
      return res.status(404).json({ message: 'Este estudiante no tiene avatar registrado' });
    }

    const buffer = Buffer.from(result.buffer);
    res.set('Content-Type', result.mime);
    res.set('Content-Disposition', `inline; filename="${result.file_name}"`);
    return res.send(buffer);
  }

  // Elimina el avatar de un estudiante
  @Delete('avatar/:estudianteId')
  async removeAvatar(
    @Param('estudianteId', ParseIntPipe) estudianteId: number,
  ) {
    // Limpiar la ruta del avatar en el registro del estudiante
    await firstValueFrom(
      this.estudianteClient.send(
        { cmd: 'update_student' },
        { id: estudianteId, estudianteDto: { avatar: null } },
      ),
    ).catch(() => {});

    return this.fileClient.send({ cmd: 'remove_avatar' }, estudianteId);
  }

  // Endpoints generales de archivos
  @Get()
  getAll() {
    return this.fileClient.send({ cmd: 'get_all_files' }, {});
  }

  @Get(':id')
  getOne(@Param('id', ParseIntPipe) id: number) {
    return this.fileClient.send({ cmd: 'get_one_file' }, id);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.fileClient.send({ cmd: 'remove_file' }, id);
  }
}
