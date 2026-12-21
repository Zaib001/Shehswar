/**
 * SHEHSWAR ONE360 — Canonical Document Attachments Controller
 *
 * Shared by both Web ERP and Mobile App for uploading & retrieving PR pictures,
 * bank deposit slips, and supporting evidence.
 */
import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  Body,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { JwtAuthGuard } from '../../core/guards/jwt-auth.guard';
import { CurrentUser } from '../../core/decorators/current-user.decorator';
import { CurrentContext } from '../../core/decorators/current-context.decorator';
import { AuthUser, SecurityContext } from '@shehswar/types';
import { AttachmentsService } from './attachments.service';

@Controller('api/v1/attachments')
@UseGuards(JwtAuthGuard)
export class AttachmentsController {
  constructor(private readonly attachmentsService: AttachmentsService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Body('entityType') entityType: string | undefined,
    @Body('entityId') entityId: string | undefined,
    @Body('provisionalReceiptId') provisionalReceiptId: string | undefined,
    @Body('companyId') bodyCompanyId: string | undefined,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    if (!file) {
      throw new BadRequestException('Please attach an image or PDF file.');
    }
    const companyId =
      (bodyCompanyId && bodyCompanyId !== 'ALL' ? bodyCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.attachmentsService.uploadFile({
      file,
      entityType,
      entityId,
      provisionalReceiptId,
      companyId,
      user,
    });
  }

  @Get()
  async list(
    @Query('entityType') entityType: string | undefined,
    @Query('entityId') entityId: string | undefined,
    @Query('provisionalReceiptId') provisionalReceiptId: string | undefined,
    @Query('companyId') queryCompanyId: string | undefined,
    @CurrentUser() user: AuthUser,
    @CurrentContext() ctx?: SecurityContext,
  ) {
    const companyId =
      (queryCompanyId && queryCompanyId !== 'ALL' ? queryCompanyId : undefined) ||
      (ctx?.companyId && ctx.companyId !== 'ALL' ? ctx.companyId : undefined) ||
      user.companyId;

    return this.attachmentsService.listAttachments({
      companyId,
      entityType,
      entityId,
      provisionalReceiptId,
      user,
    });
  }

  @Get(':id/file')
  async download(
    @Param('id') id: string,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const { record, buffer } = await this.attachmentsService.getFileForDownload(id, user);
    res.setHeader('Content-Type', record.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${record.fileName}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.attachmentsService.deleteAttachment(id, user);
  }
}
