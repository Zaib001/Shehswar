/**
 * SHEHSWAR ONE360 — Persistent File & Image Attachment Storage Service
 *
 * Stores uploaded PR pictures, deposit slips, and supporting documents persistently
 * outside rotating release folders (configurable via SHEHSWAR_STORAGE_DIR),
 * records metadata in `document_attachments`, and enforces Company + Geo-RBAC isolation
 * on download and deletion.
 */
import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
  ForbiddenException,
} from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../../core/database/prisma.service';
import { GeoScopeService } from '../../core/security/geo-scope.service';
import { AuthUser } from '@shehswar/types';
import { uuidv7 } from '@shehswar/shared';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);
  private readonly storageRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly geoScope: GeoScopeService,
  ) {
    this.storageRoot = this.resolveStorageRoot();
    this.ensureDirectory(this.storageRoot);
  }

  private resolveStorageRoot(): string {
    if (process.env.SHEHSWAR_STORAGE_DIR && process.env.SHEHSWAR_STORAGE_DIR.trim()) {
      return path.resolve(process.env.SHEHSWAR_STORAGE_DIR.trim());
    }
    // On Windows production server (C:\ShehswarServer), store outside rotating release folder
    if (process.platform === 'win32' && fs.existsSync('C:\\ShehswarServer')) {
      return 'C:\\ShehswarServer\\storage\\attachments';
    }
    return path.resolve(process.cwd(), 'storage', 'attachments');
  }

  private ensureDirectory(dirPath: string) {
    try {
      if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
      }
    } catch (err: any) {
      this.logger.warn(`Unable to create storage directory ${dirPath}: ${err.message}`);
    }
  }

  private sanitizeFilename(originalName: string): string {
    const base = path.basename(originalName || 'upload.jpg');
    return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 140) || 'upload.bin';
  }

  async uploadFile(params: {
    file: Express.Multer.File;
    entityType?: string;
    entityId?: string;
    provisionalReceiptId?: string;
    companyId: string;
    user: AuthUser;
  }) {
    const { file, user } = params;
    if (!file || !file.buffer || file.buffer.length === 0) {
      throw new BadRequestException('No file uploaded or file is empty.');
    }

    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      throw new BadRequestException(
        `Unsupported file type "${mime}". Allowed types: JPEG, PNG, WEBP, PDF.`,
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES || file.buffer.length > MAX_FILE_SIZE_BYTES) {
      throw new BadRequestException('File size exceeds maximum limit of 10 MB.');
    }

    const id = uuidv7();
    const cleanName = this.sanitizeFilename(file.originalname);
    const ext = path.extname(cleanName) || (mime === 'application/pdf' ? '.pdf' : '.jpg');
    const storedName = `${id}${ext}`;
    const companyDir = path.join(this.storageRoot, params.companyId || 'default');
    this.ensureDirectory(companyDir);
    const fullPath = path.join(companyDir, storedName);

    fs.writeFileSync(fullPath, file.buffer);

    const entityType = (params.entityType || 'PROVISIONAL_RECEIPT').toUpperCase();
    const record = await this.prisma.documentAttachment.create({
      data: {
        id,
        organizationId: user.organizationId,
        companyId: params.companyId,
        entityType,
        entityId: params.entityId || null,
        provisionalReceiptId: params.provisionalReceiptId || null,
        fileName: cleanName,
        storedName,
        mimeType: mime,
        sizeBytes: file.buffer.length,
        storagePath: fullPath,
        uploadedById: user.id,
      },
    });

    return {
      id: record.id,
      entityType: record.entityType,
      entityId: record.entityId,
      provisionalReceiptId: record.provisionalReceiptId,
      fileName: record.fileName,
      mimeType: record.mimeType,
      sizeBytes: record.sizeBytes,
      url: `/api/v1/attachments/${record.id}/file`,
      createdAt: record.createdAt,
    };
  }

  async listAttachments(params: {
    companyId: string;
    entityType?: string;
    entityId?: string;
    provisionalReceiptId?: string;
    user: AuthUser;
  }) {
    const where: any = { companyId: params.companyId };
    if (params.entityType) where.entityType = params.entityType.toUpperCase();
    if (params.entityId) where.entityId = params.entityId;
    if (params.provisionalReceiptId) where.provisionalReceiptId = params.provisionalReceiptId;

    const scope = await this.geoScope.resolveScope(params.user, params.companyId);
    if (!scope.isCompanyWide) {
      where.OR = [
        { uploadedById: params.user.id },
        ...(scope.allowedDealerIds && scope.allowedDealerIds.length > 0
          ? [{ provisionalReceipt: { partyDealerId: { in: scope.allowedDealerIds } } }]
          : []),
      ];
    }

    const rows = await this.prisma.documentAttachment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return rows.map((r) => ({
      id: r.id,
      entityType: r.entityType,
      entityId: r.entityId,
      provisionalReceiptId: r.provisionalReceiptId,
      fileName: r.fileName,
      mimeType: r.mimeType,
      sizeBytes: r.sizeBytes,
      url: `/api/v1/attachments/${r.id}/file`,
      uploadedById: r.uploadedById,
      createdAt: r.createdAt,
    }));
  }

  async getFileForDownload(id: string, user: AuthUser) {
    const record = await this.prisma.documentAttachment.findUnique({
      where: { id },
      include: {
        provisionalReceipt: {
          select: { id: true, companyId: true, partyDealerId: true, salesOfficerId: true, createdById: true },
        },
      },
    });
    if (!record) {
      throw new NotFoundException('Attachment not found.');
    }

    // Enforce company isolation
    const isAdminOrCross = this.geoScope.isAdminOrSuper(user) || user.permissions?.includes('company:cross_company_view');
    if (!isAdminOrCross && record.companyId !== user.companyId) {
      throw new ForbiddenException('Access denied: attachment belongs to another company.');
    }

    // Enforce Geo-RBAC for non-company-wide roles
    if (!this.geoScope.isCompanyWideUser(user)) {
      const isUploader = record.uploadedById === user.id;
      const pr = record.provisionalReceipt;
      if (!isUploader && pr) {
        const isOwnPr = pr.salesOfficerId === user.id || pr.createdById === user.id;
        if (!isOwnPr && pr.partyDealerId) {
          await this.geoScope.assertDealerAccess(user, record.companyId, pr.partyDealerId);
        } else if (!isOwnPr) {
          throw new ForbiddenException('Access denied: attachment is outside your authorized scope.');
        }
      } else if (!isUploader && !pr) {
        throw new ForbiddenException('Access denied: attachment is outside your authorized scope.');
      }
    }

    if (!fs.existsSync(record.storagePath)) {
      throw new NotFoundException('Attachment file is missing from storage.');
    }

    return {
      record,
      buffer: fs.readFileSync(record.storagePath),
    };
  }

  async deleteAttachment(id: string, user: AuthUser) {
    const record = await this.prisma.documentAttachment.findUnique({
      where: { id },
      include: {
        provisionalReceipt: { select: { id: true, status: true } },
      },
    });
    if (!record) throw new NotFoundException('Attachment not found.');

    const isAdmin = this.geoScope.isAdminOrSuper(user);
    if (!isAdmin && record.uploadedById !== user.id) {
      throw new ForbiddenException('Only the uploader or an Administrator can delete this attachment.');
    }
    if (!isAdmin && record.companyId !== user.companyId) {
      throw new ForbiddenException('Access denied: attachment belongs to another company.');
    }
    if (!isAdmin && record.provisionalReceipt && ['POSTED', 'APPROVED'].includes(record.provisionalReceipt.status)) {
      throw new ForbiddenException('Cannot delete an attachment linked to an approved or posted Provisional Receipt.');
    }

    await this.prisma.documentAttachment.delete({ where: { id } });
    try {
      if (fs.existsSync(record.storagePath)) {
        fs.unlinkSync(record.storagePath);
      }
    } catch (err: any) {
      this.logger.warn(`Failed to remove file from disk ${record.storagePath}: ${err.message}`);
    }
    return { deleted: true, id };
  }
}
