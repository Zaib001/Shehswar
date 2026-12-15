-- CreateEnum
CREATE TYPE "PricingPhase" AS ENUM ('CASH', 'SEASONAL', 'ADVANCE_BOOKING', 'VD', 'NET_RATE');

-- CreateTable
CREATE TABLE "platform_tenants" (
    "id" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "platform_tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "legalName" VARCHAR(200),
    "taxId" VARCHAR(50),
    "strnId" VARCHAR(50),
    "logoUrl" VARCHAR(500),
    "industry" VARCHAR(100),
    "country" VARCHAR(100) NOT NULL DEFAULT 'Pakistan',
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "timezone" VARCHAR(50) NOT NULL DEFAULT 'Asia/Karachi',
    "email" VARCHAR(255),
    "phone" VARCHAR(50),
    "address" TEXT,
    "createdBy" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "parentCompanyId" UUID,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "legalName" VARCHAR(200),
    "companyType" VARCHAR(50) NOT NULL DEFAULT 'PARENT_MANUFACTURING',
    "isParent" BOOLEAN NOT NULL DEFAULT false,
    "taxId" VARCHAR(50),
    "strnId" VARCHAR(50),
    "logoUrl" TEXT,
    "currencyCode" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "financialYear" VARCHAR(10),
    "email" VARCHAR(255),
    "phone" VARCHAR(50),
    "address" TEXT,
    "managerName" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plants" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "location" VARCHAR(255),
    "address" TEXT,
    "managerName" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "plants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branches" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "address" VARCHAR(255),
    "city" VARCHAR(100),
    "regionName" VARCHAR(100),
    "managerName" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "departments" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "managerName" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "departments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouses" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "plantId" UUID,
    "branchId" UUID,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "type" VARCHAR(50) NOT NULL DEFAULT 'GENERAL',
    "location" VARCHAR(255),
    "address" TEXT,
    "managerName" VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regions" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "managerId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "regions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "zones" (
    "id" UUID NOT NULL,
    "regionId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "managerId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "territories" (
    "id" UUID NOT NULL,
    "zoneId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "managerId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "territories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "departmentId" UUID,
    "plantId" UUID,
    "branchId" UUID,
    "employeeCode" VARCHAR(50) NOT NULL,
    "firstName" VARCHAR(100) NOT NULL,
    "lastName" VARCHAR(100) NOT NULL,
    "fatherName" VARCHAR(100),
    "cnic" VARCHAR(50),
    "licenseNumber" VARCHAR(100),
    "address" TEXT,
    "agencyType" VARCHAR(100),
    "salary" DECIMAL(18,2) DEFAULT 0,
    "phone" VARCHAR(50),
    "email" VARCHAR(255),
    "position" VARCHAR(100) NOT NULL,
    "joiningDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resignationDate" TIMESTAMPTZ(6),
    "terminationDate" TIMESTAMPTZ(6),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "managerId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID,
    "email" VARCHAR(255) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "firstName" VARCHAR(100) NOT NULL,
    "lastName" VARCHAR(100) NOT NULL,
    "phone" VARCHAR(50),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "isSuperAdmin" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMPTZ(6),
    "lastLoginAt" TIMESTAMPTZ(6),
    "passwordChangedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" VARCHAR(255),
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "resource" VARCHAR(100) NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "code" VARCHAR(150) NOT NULL,
    "description" VARCHAR(255),
    "isSensitive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "id" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "companyId" UUID,
    "plantId" UUID,
    "branchId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_sessions" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" VARCHAR(255) NOT NULL,
    "userAgent" VARCHAR(500),
    "ipAddress" VARCHAR(50),
    "isRevoked" BOOLEAN NOT NULL DEFAULT false,
    "lastActiveAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" VARCHAR(255) NOT NULL,
    "isUsed" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "actorId" UUID NOT NULL,
    "actorEmail" VARCHAR(255),
    "resource" VARCHAR(100) NOT NULL,
    "resourceId" VARCHAR(100) NOT NULL,
    "action" VARCHAR(100) NOT NULL,
    "previousState" JSONB,
    "newState" JSONB,
    "changedFields" VARCHAR(100)[],
    "correlationId" VARCHAR(100) NOT NULL,
    "ipAddress" VARCHAR(50),
    "userAgent" VARCHAR(500),
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_event_outbox" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "actorId" UUID,
    "eventName" VARCHAR(150) NOT NULL,
    "eventVersion" INTEGER NOT NULL DEFAULT 1,
    "aggregateType" VARCHAR(100) NOT NULL,
    "aggregateId" VARCHAR(100) NOT NULL,
    "payload" JSONB NOT NULL,
    "correlationId" VARCHAR(100) NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMPTZ(6),
    "lockedAt" TIMESTAMPTZ(6),
    "lockedBy" VARCHAR(100),
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMPTZ(6),

    CONSTRAINT "domain_event_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "idempotency_records" (
    "id" UUID NOT NULL,
    "key" VARCHAR(255) NOT NULL,
    "organizationId" UUID NOT NULL,
    "userId" UUID,
    "endpoint" VARCHAR(255) NOT NULL,
    "requestHash" VARCHAR(64) NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "expiresAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_sequences" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "documentType" VARCHAR(50) NOT NULL,
    "fiscalYear" INTEGER NOT NULL,
    "prefix" VARCHAR(20) NOT NULL,
    "currentNumber" BIGINT NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "id" UUID NOT NULL,
    "organizationId" UUID,
    "companyId" UUID,
    "scope" VARCHAR(50) NOT NULL,
    "scopeId" UUID,
    "key" VARCHAR(100) NOT NULL,
    "value" JSONB NOT NULL,
    "isEncrypted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flags" (
    "id" UUID NOT NULL,
    "key" VARCHAR(100) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "description" VARCHAR(255),
    "isEnabledGlobally" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "feature_flags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feature_flag_overrides" (
    "id" UUID NOT NULL,
    "flagId" UUID NOT NULL,
    "organizationId" UUID,
    "companyId" UUID,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "feature_flag_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "file_metadata" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "provider" VARCHAR(50) NOT NULL,
    "storageKey" VARCHAR(500) NOT NULL,
    "bucket" VARCHAR(100) NOT NULL,
    "originalFileName" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "fileSizeBytes" BIGINT NOT NULL,
    "sha256Hash" VARCHAR(64) NOT NULL,
    "classification" VARCHAR(50) NOT NULL DEFAULT 'INTERNAL',
    "entityType" VARCHAR(100),
    "entityId" VARCHAR(100),
    "uploadedById" UUID NOT NULL,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_metadata_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_rules" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "documentType" VARCHAR(50) NOT NULL,
    "minAmount" DECIMAL(18,2),
    "maxAmount" DECIMAL(18,2),
    "ruleConfig" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approval_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "documentType" VARCHAR(50) NOT NULL,
    "documentId" VARCHAR(100) NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING_APPROVAL',
    "currentLevel" INTEGER NOT NULL DEFAULT 1,
    "totalLevels" INTEGER NOT NULL DEFAULT 1,
    "requestedById" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_history" (
    "id" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "actorId" UUID NOT NULL,
    "action" VARCHAR(50) NOT NULL,
    "level" INTEGER NOT NULL,
    "comments" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "subject" VARCHAR(255),
    "bodyTemplate" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_queue_items" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "recipientId" UUID NOT NULL,
    "channel" VARCHAR(50) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "payload" JSONB,
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(6),

    CONSTRAINT "notification_queue_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_notifications" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "linkUrl" VARCHAR(500),
    "category" VARCHAR(50) NOT NULL DEFAULT 'SYSTEM',
    "priority" VARCHAR(50) NOT NULL DEFAULT 'NORMAL',
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "readAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendors" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "legalName" VARCHAR(200),
    "vendorType" VARCHAR(50) NOT NULL DEFAULT 'RAW_MATERIAL',
    "category" VARCHAR(100) NOT NULL DEFAULT 'GENERAL',
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "ntn" VARCHAR(50),
    "strn" VARCHAR(50),
    "registrationNo" VARCHAR(100),
    "country" VARCHAR(100) NOT NULL DEFAULT 'Pakistan',
    "city" VARCHAR(100),
    "address" TEXT,
    "contactPerson" VARCHAR(100),
    "phone" VARCHAR(50),
    "email" VARCHAR(255),
    "website" VARCHAR(255),
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "paymentTerms" VARCHAR(100) NOT NULL DEFAULT '30_DAYS_CREDIT',
    "creditLimit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "bankDetails" JSONB,
    "rating" DECIMAL(3,2) NOT NULL DEFAULT 5.0,
    "notes" TEXT,
    "createdBy" VARCHAR(100),
    "updatedBy" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_documents" (
    "id" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "documentType" VARCHAR(50) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "fileUrl" VARCHAR(500) NOT NULL,
    "fileSize" BIGINT,
    "expiryDate" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_requisitions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "departmentId" UUID,
    "prNumber" VARCHAR(50) NOT NULL,
    "requestedById" UUID NOT NULL,
    "requestedByName" VARCHAR(150),
    "requiredDate" DATE NOT NULL,
    "priority" VARCHAR(50) NOT NULL DEFAULT 'NORMAL',
    "purpose" VARCHAR(500) NOT NULL,
    "notes" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "totalEstimatedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "approvedAt" TIMESTAMPTZ(6),
    "approvedById" UUID,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "purchase_requisitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_requisition_items" (
    "id" UUID NOT NULL,
    "prId" UUID NOT NULL,
    "materialId" UUID,
    "materialType" VARCHAR(50),
    "uomId" UUID,
    "materialCodeSnapshot" VARCHAR(100),
    "materialNameSnapshot" VARCHAR(255),
    "uomCodeSnapshot" VARCHAR(50),
    "itemName" VARCHAR(200) NOT NULL,
    "category" VARCHAR(100) NOT NULL DEFAULT 'RAW_MATERIAL',
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" VARCHAR(50) NOT NULL DEFAULT 'KG',
    "requiredDate" DATE NOT NULL,
    "specification" TEXT,
    "estimatedRate" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "estimatedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_requisition_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "request_for_quotations" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "rfqNumber" VARCHAR(50) NOT NULL,
    "prId" UUID,
    "title" VARCHAR(200) NOT NULL,
    "issueDate" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deadline" DATE NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "request_for_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfq_vendors" (
    "id" UUID NOT NULL,
    "rfqId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "invitedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" VARCHAR(50) NOT NULL DEFAULT 'INVITED',
    "notes" TEXT,

    CONSTRAINT "rfq_vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_quotations" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "rfqId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "quotationNumber" VARCHAR(100) NOT NULL,
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "deliveryLeadDays" INTEGER NOT NULL DEFAULT 7,
    "paymentTerms" VARCHAR(100) NOT NULL DEFAULT '30_DAYS_CREDIT',
    "validityDate" DATE NOT NULL,
    "warranty" VARCHAR(200),
    "notes" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'RECEIVED',
    "isSelected" BOOLEAN NOT NULL DEFAULT false,
    "selectionJustification" TEXT,
    "selectedAt" TIMESTAMPTZ(6),
    "selectedById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_quotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_quotation_items" (
    "id" UUID NOT NULL,
    "quotationId" UUID NOT NULL,
    "itemName" VARCHAR(200) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" VARCHAR(50) NOT NULL DEFAULT 'KG',
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discountRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,

    CONSTRAINT "vendor_quotation_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "departmentId" UUID,
    "vendorId" UUID NOT NULL,
    "warehouseId" UUID,
    "prId" UUID,
    "rfqId" UUID,
    "poNumber" VARCHAR(50) NOT NULL,
    "orderDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "paymentTerms" VARCHAR(100) NOT NULL DEFAULT '30_DAYS_CREDIT',
    "deliveryLocation" VARCHAR(255),
    "expectedDeliveryDate" DATE,
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "createdById" UUID,
    "approvedAt" TIMESTAMPTZ(6),
    "approvedById" UUID,
    "cancellationReason" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_items" (
    "id" UUID NOT NULL,
    "poId" UUID NOT NULL,
    "materialId" UUID,
    "materialType" VARCHAR(50),
    "uomId" UUID,
    "taxCategoryId" UUID,
    "materialCodeSnapshot" VARCHAR(100),
    "materialNameSnapshot" VARCHAR(255),
    "uomCodeSnapshot" VARCHAR(50),
    "taxRateSnapshot" DECIMAL(5,2),
    "specificationSnapshot" TEXT,
    "itemName" VARCHAR(200) NOT NULL,
    "category" VARCHAR(100) NOT NULL DEFAULT 'RAW_MATERIAL',
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit" VARCHAR(50) NOT NULL DEFAULT 'KG',
    "unitRate" DECIMAL(18,2) NOT NULL,
    "taxRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discountRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(18,2) NOT NULL,
    "receivedQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_notes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "poId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "grnNumber" VARCHAR(50) NOT NULL,
    "receivedDate" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receivedById" UUID NOT NULL,
    "receivedByName" VARCHAR(150),
    "carrierName" VARCHAR(100),
    "vehicleNumber" VARCHAR(50),
    "deliveryNoteNumber" VARCHAR(100),
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "qcStatus" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "qcNotes" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "goods_receipt_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_note_items" (
    "id" UUID NOT NULL,
    "grnId" UUID NOT NULL,
    "poItemId" UUID,
    "materialId" UUID,
    "materialType" VARCHAR(50),
    "uomId" UUID,
    "materialCodeSnapshot" VARCHAR(100),
    "materialNameSnapshot" VARCHAR(255),
    "uomCodeSnapshot" VARCHAR(50),
    "itemName" VARCHAR(200) NOT NULL,
    "orderedQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "receivedQuantity" DECIMAL(18,4) NOT NULL,
    "acceptedQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "rejectedQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "unit" VARCHAR(50) NOT NULL DEFAULT 'KG',
    "packageCondition" VARCHAR(50) NOT NULL DEFAULT 'INTACT',
    "batchNumber" VARCHAR(100),
    "expiryDate" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "goods_receipt_note_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_performances" (
    "id" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "totalOrders" INTEGER NOT NULL DEFAULT 0,
    "completedOrders" INTEGER NOT NULL DEFAULT 0,
    "onTimeDeliveryRate" DECIMAL(5,2) NOT NULL DEFAULT 100.0,
    "rejectionRate" DECIMAL(5,2) NOT NULL DEFAULT 0.0,
    "averageLeadDays" DECIMAL(5,1) NOT NULL DEFAULT 0.0,
    "overallRating" DECIMAL(3,2) NOT NULL DEFAULT 5.0,
    "lastEvaluatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evaluationNotes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_performances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "units_of_measure" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "category" VARCHAR(50) NOT NULL,
    "symbol" VARCHAR(20),
    "decimalPlaces" INTEGER NOT NULL DEFAULT 3,
    "isBaseUnit" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "units_of_measure_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uom_conversions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "fromUomId" UUID NOT NULL,
    "toUomId" UUID NOT NULL,
    "conversionFactor" DECIMAL(18,8) NOT NULL,
    "rawMaterialId" UUID,
    "packingMaterialId" UUID,
    "finishedProductId" UUID,
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "uom_conversions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "material_categories" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "categoryType" VARCHAR(50) NOT NULL DEFAULT 'RAW_MATERIAL',
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "material_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_materials" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "categoryId" UUID,
    "baseUomId" UUID,
    "purchaseUomId" UUID,
    "materialCode" VARCHAR(100) NOT NULL,
    "materialName" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "purchaseConversionFactor" DECIMAL(18,8),
    "batchControlled" BOOLEAN NOT NULL DEFAULT false,
    "expiryControlled" BOOLEAN NOT NULL DEFAULT false,
    "shelfLifeDays" INTEGER,
    "qcRequired" BOOLEAN NOT NULL DEFAULT false,
    "minimumStock" DECIMAL(18,4),
    "maximumStock" DECIMAL(18,4),
    "reorderLevel" DECIMAL(18,4),
    "storageRequirements" VARCHAR(255),
    "grade" VARCHAR(100),
    "specifications" TEXT,
    "isHazardous" BOOLEAN NOT NULL DEFAULT false,
    "urduName" VARCHAR(255),
    "standardCost" DECIMAL(18,4),
    "lastPurchaseCost" DECIMAL(18,4),
    "averageCost" DECIMAL(18,4),
    "hsCode" VARCHAR(50),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "customFields" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "raw_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "packing_materials" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "categoryId" UUID,
    "baseUomId" UUID,
    "purchaseUomId" UUID,
    "materialCode" VARCHAR(100) NOT NULL,
    "materialName" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "packCompatibility" VARCHAR(255),
    "batchControlled" BOOLEAN NOT NULL DEFAULT false,
    "minimumStock" DECIMAL(18,4),
    "maximumStock" DECIMAL(18,4),
    "reorderLevel" DECIMAL(18,4),
    "urduName" VARCHAR(255),
    "standardCost" DECIMAL(18,4),
    "lastPurchaseCost" DECIMAL(18,4),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "customFields" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "packing_materials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_categories" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "taxClassification" VARCHAR(100),
    "taxRate" DECIMAL(5,2),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pack_sizes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "uomId" UUID,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pack_sizes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finished_products" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "categoryId" UUID,
    "packSizeId" UUID,
    "baseUomId" UUID,
    "salesUomId" UUID,
    "productCode" VARCHAR(100) NOT NULL,
    "sku" VARCHAR(100),
    "productName" VARCHAR(255) NOT NULL,
    "urduName" VARCHAR(255),
    "brand" VARCHAR(100),
    "grade" VARCHAR(100),
    "productType" VARCHAR(100),
    "mType" VARCHAR(100),
    "fertilizerType" VARCHAR(100),
    "productForm" VARCHAR(50),
    "packagingMaterialId" UUID,
    "packingQuantity" DECIMAL(18,4),
    "packingUnit" VARCHAR(50),
    "ppc" INTEGER,
    "bagWeight" DECIMAL(18,4),
    "barcode" VARCHAR(100),
    "batchControlled" BOOLEAN NOT NULL DEFAULT true,
    "expiryControlled" BOOLEAN NOT NULL DEFAULT false,
    "shelfLifeDays" INTEGER,
    "minimumStock" DECIMAL(18,4),
    "reorderLevel" DECIMAL(18,4),
    "standardCost" DECIMAL(18,4),
    "defaultSellingPrice" DECIMAL(18,4),
    "hsCode" VARCHAR(50),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "customFields" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "finished_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_batches" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "finishedProductId" UUID NOT NULL,
    "batchNumber" VARCHAR(100) NOT NULL,
    "manufacturingDate" DATE NOT NULL,
    "expiryDate" DATE,
    "initialQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "availableQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "allocatedQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "status" VARCHAR(50) NOT NULL DEFAULT 'RELEASED',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_costings" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "finishedProductId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "batchOutputQuantity" DECIMAL(18,4) NOT NULL,
    "packSize" DECIMAL(18,4) NOT NULL,
    "packSizeUnit" VARCHAR(50),
    "totalVolume" DECIMAL(18,4) NOT NULL,
    "totalRawMaterialCost" DECIMAL(18,2) NOT NULL,
    "totalPackagingCost" DECIMAL(18,2) NOT NULL,
    "totalBatchCost" DECIMAL(18,2) NOT NULL,
    "costPerUnit" DECIMAL(18,2) NOT NULL,
    "previousCost" DECIMAL(18,2),
    "costDifference" DECIMAL(18,2),
    "costDifferencePct" DECIMAL(5,2),
    "notes" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_costings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_costing_material_lines" (
    "id" UUID NOT NULL,
    "costingId" UUID NOT NULL,
    "rawMaterialId" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unitCost" DECIMAL(18,4) NOT NULL,
    "totalCost" DECIMAL(18,2) NOT NULL,
    "uomName" VARCHAR(50),

    CONSTRAINT "product_costing_material_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_costing_packaging_lines" (
    "id" UUID NOT NULL,
    "costingId" UUID NOT NULL,
    "packingMaterialId" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unitCost" DECIMAL(18,4) NOT NULL,
    "totalCost" DECIMAL(18,2) NOT NULL,
    "uomName" VARCHAR(50),

    CONSTRAINT "product_costing_packaging_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_locations" (
    "id" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "parentLocationId" UUID,
    "locationCode" VARCHAR(50) NOT NULL,
    "locationName" VARCHAR(200) NOT NULL,
    "locationType" VARCHAR(50) NOT NULL,
    "capacity" DECIMAL(18,4),
    "capacityUom" VARCHAR(20),
    "allowedMaterialCategory" VARCHAR(100),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "warehouse_locations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "production_lines" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "plantId" UUID,
    "lineCode" VARCHAR(50) NOT NULL,
    "lineName" VARCHAR(200) NOT NULL,
    "capacity" DECIMAL(18,4),
    "capacityUomId" UUID,
    "productCompatibility" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "production_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shifts" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "plantId" UUID,
    "shiftCode" VARCHAR(50) NOT NULL,
    "shiftName" VARCHAR(100) NOT NULL,
    "startTime" VARCHAR(10) NOT NULL,
    "endTime" VARCHAR(10) NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qc_specifications" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(100) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "appliesToType" VARCHAR(50) NOT NULL,
    "rawMaterialId" UUID,
    "finishedProductId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "qc_specifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qc_parameters" (
    "id" UUID NOT NULL,
    "specificationId" UUID NOT NULL,
    "parameterName" VARCHAR(200) NOT NULL,
    "minimumValue" DECIMAL(18,6),
    "maximumValue" DECIMAL(18,6),
    "targetValue" DECIMAL(18,6),
    "uom" VARCHAR(50),
    "testMethod" VARCHAR(200),
    "mandatory" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "qc_parameters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "formula_boms" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "finishedProductId" UUID NOT NULL,
    "formulaCode" VARCHAR(100) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "standardBatchSize" DECIMAL(18,4) NOT NULL,
    "batchSizeUomId" UUID,
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "notes" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "approvedAt" TIMESTAMPTZ(6),
    "approvedById" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "formula_boms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "formula_bom_components" (
    "id" UUID NOT NULL,
    "formulaId" UUID NOT NULL,
    "componentType" VARCHAR(50) NOT NULL,
    "rawMaterialId" UUID,
    "packingMaterialId" UUID,
    "quantity" DECIMAL(18,6) NOT NULL,
    "uomId" UUID,
    "expectedWastagePercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "notes" VARCHAR(255),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "formula_bom_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_terms" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "days" INTEGER NOT NULL DEFAULT 0,
    "paymentType" VARCHAR(50) NOT NULL,
    "description" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "payment_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_categories" (
    "id" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "rate" DECIMAL(5,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "effectiveTo" DATE,
    "description" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "tax_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intercompany_pricing_rules" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "sourceCompanyId" UUID NOT NULL,
    "targetCompanyId" UUID NOT NULL,
    "finishedProductId" UUID,
    "productCategoryId" UUID,
    "pricingMethod" VARCHAR(50) NOT NULL,
    "markupPercent" DECIMAL(5,2),
    "fixedMarkupAmount" DECIMAL(18,2),
    "manualApprovedPrice" DECIMAL(18,4),
    "effectiveFrom" DATE,
    "effectiveTo" DATE,
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "approvedAt" TIMESTAMPTZ(6),
    "approvedById" UUID,
    "notes" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "intercompany_pricing_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reason_codes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "category" VARCHAR(50) NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "reason_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dealers" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "territoryId" UUID,
    "assignedFieldOfficerId" UUID,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "businessName" VARCHAR(200),
    "contactPerson" VARCHAR(100),
    "phone" VARCHAR(50) NOT NULL,
    "email" VARCHAR(255),
    "city" VARCHAR(100),
    "address" TEXT,
    "creditLimit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currentBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "annualAgreementTarget" DECIMAL(18,2) DEFAULT 0,
    "monthlySalesTarget" DECIMAL(18,2) DEFAULT 0,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "deletedAt" TIMESTAMPTZ(6),

    CONSTRAINT "dealers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_officer_dealer_assignments" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "dealerId" UUID NOT NULL,
    "assignedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_officer_dealer_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dealer_assignment_history" (
    "id" UUID NOT NULL,
    "dealerId" UUID NOT NULL,
    "salesOfficerId" UUID,
    "territoryId" UUID,
    "effectiveFrom" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(6),
    "assignedById" VARCHAR(100),
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "dealer_assignment_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_market_assignments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "employeeId" UUID,
    "regionId" UUID,
    "zoneId" UUID,
    "territoryId" UUID,
    "roleScope" VARCHAR(50) NOT NULL DEFAULT 'SALES_OFFICER',
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(6),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_market_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_invoices" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "date" TIMESTAMPTZ(6) NOT NULL,
    "receivedOn" TIMESTAMPTZ(6),
    "reference" VARCHAR(100),
    "vendorInvoiceNo" VARCHAR(100),
    "postingStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "isComplete" BOOLEAN NOT NULL DEFAULT false,
    "isChecked" BOOLEAN NOT NULL DEFAULT false,
    "vendorId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "grossAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "discountRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "salesTaxPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" VARCHAR(100),
    "editedById" VARCHAR(100),
    "postedAt" TIMESTAMPTZ(6),
    "postedById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_invoice_items" (
    "id" UUID NOT NULL,
    "purchaseInvoiceId" UUID NOT NULL,
    "materialType" VARCHAR(50) NOT NULL DEFAULT 'RAW_MATERIAL',
    "rawMaterialId" UUID,
    "packingMaterialId" UUID,
    "finishedProductId" UUID,
    "itemName" VARCHAR(255) NOT NULL,
    "packing" VARCHAR(100),
    "quantity" DECIMAL(18,4) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "grossAmount" DECIMAL(18,4) NOT NULL,
    "discountRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "taxPercent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,4) NOT NULL,
    "phaseCategory" VARCHAR(100),

    CONSTRAINT "purchase_invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_document_attachments" (
    "id" UUID NOT NULL,
    "purchaseInvoiceId" UUID NOT NULL,
    "documentType" VARCHAR(50) NOT NULL DEFAULT 'VENDOR_INVOICE',
    "documentNumber" VARCHAR(100),
    "fileName" VARCHAR(255) NOT NULL,
    "fileUrl" VARCHAR(500) NOT NULL,
    "fileSizeBytes" BIGINT,
    "mimeType" VARCHAR(100),
    "extractedData" JSONB,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "purchase_document_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_returns" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "purchaseInvoiceId" UUID,
    "date" TIMESTAMPTZ(6) NOT NULL,
    "vendorId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "postingStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "grossAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "createdById" VARCHAR(100),
    "postedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "purchase_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_items" (
    "id" UUID NOT NULL,
    "purchaseReturnId" UUID NOT NULL,
    "materialType" VARCHAR(50) NOT NULL DEFAULT 'RAW_MATERIAL',
    "rawMaterialId" UUID,
    "packingMaterialId" UUID,
    "finishedProductId" UUID,
    "itemName" VARCHAR(255) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "netAmount" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "purchase_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_orders" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "orderNumber" VARCHAR(50) NOT NULL,
    "dealerId" UUID NOT NULL,
    "salesOfficerId" UUID,
    "warehouseId" UUID,
    "rateListId" UUID,
    "rateListVersionId" UUID,
    "schemeId" UUID,
    "paymentTerm" VARCHAR(50) DEFAULT 'CASH',
    "orderDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "rejectionReason" TEXT,
    "totalAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,2) DEFAULT 0,
    "freeQuantityTotal" DECIMAL(18,4) DEFAULT 0,
    "pricingPhase" VARCHAR(50) DEFAULT 'CASH',
    "appliedSchemeName" VARCHAR(200),
    "commercialCondition" VARCHAR(255),
    "documentFormat" VARCHAR(50) NOT NULL DEFAULT 'COMMERCIAL_FULL',
    "notes" TEXT,
    "is_acknowledged" BOOLEAN NOT NULL DEFAULT false,
    "acknowledged_at" TIMESTAMPTZ(6),
    "approvedAt" TIMESTAMPTZ(6),
    "approvedById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,
    "territoryId" UUID,
    "zoneId" UUID,
    "regionId" UUID,
    "areaManagerId" UUID,
    "businessManagerId" UUID,
    "createdById" VARCHAR(100),

    CONSTRAINT "sales_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_order_items" (
    "id" UUID NOT NULL,
    "salesOrderId" UUID NOT NULL,
    "finishedProductId" UUID,
    "rateListId" UUID,
    "rateListVersionId" UUID,
    "schemeId" UUID,
    "batchId" UUID,
    "batchNumber" VARCHAR(100),
    "productName" VARCHAR(255) NOT NULL,
    "packing" VARCHAR(100),
    "quantity" DECIMAL(18,4) NOT NULL,
    "baseRate" DECIMAL(18,4),
    "unitPrice" DECIMAL(18,4) NOT NULL,
    "discountPercent" DECIMAL(8,2) DEFAULT 0,
    "discountAmount" DECIMAL(18,4) DEFAULT 0,
    "freeQuantity" DECIMAL(18,4) DEFAULT 0,
    "totalPrice" DECIMAL(18,4) NOT NULL,
    "commercialCondition" VARCHAR(255),
    "pricingBreakdown" JSONB,

    CONSTRAINT "sales_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_invoices" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "invoiceNumber" VARCHAR(50) NOT NULL,
    "salesOrderId" UUID,
    "dealerId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "invoiceDate" TIMESTAMPTZ(6) NOT NULL,
    "postingStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "grossAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" VARCHAR(100),
    "postedAt" TIMESTAMPTZ(6),
    "salesOfficerId" UUID,
    "territoryId" UUID,
    "zoneId" UUID,
    "areaManagerId" UUID,
    "regionId" UUID,
    "businessManagerId" UUID,
    "documentFormat" VARCHAR(50) NOT NULL DEFAULT 'COMMERCIAL_FULL',
    "pricingPhase" VARCHAR(50) DEFAULT 'CASH',
    "commercialCondition" VARCHAR(255),
    "isDeliveryChallan" BOOLEAN NOT NULL DEFAULT false,
    "batchNumber" VARCHAR(100),
    "cartons" INTEGER,
    "schemeDescription" VARCHAR(255),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_invoice_items" (
    "id" UUID NOT NULL,
    "salesInvoiceId" UUID NOT NULL,
    "finishedProductId" UUID,
    "batchId" UUID,
    "batchNumber" VARCHAR(100),
    "productName" VARCHAR(255) NOT NULL,
    "packing" VARCHAR(100),
    "quantity" DECIMAL(18,4) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "grossAmount" DECIMAL(18,4) NOT NULL,
    "discountAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "netAmount" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "sales_invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_returns" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "salesInvoiceId" UUID,
    "dealerId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "returnDate" TIMESTAMPTZ(6) NOT NULL,
    "postingStatus" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "netAmount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reason" TEXT,
    "postedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_return_items" (
    "id" UUID NOT NULL,
    "salesReturnId" UUID NOT NULL,
    "finishedProductId" UUID,
    "productName" VARCHAR(255) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "netAmount" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "sales_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dealer_payment_receipts" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "receiptNumber" VARCHAR(50) NOT NULL,
    "dealerId" UUID NOT NULL,
    "salesOfficerId" UUID,
    "paymentType" VARCHAR(50) NOT NULL DEFAULT 'BANK',
    "amount" DECIMAL(18,2) NOT NULL,
    "paymentDate" TIMESTAMPTZ(6) NOT NULL,
    "bankName" VARCHAR(100),
    "referenceNumber" VARCHAR(100),
    "receiptImageUrl" VARCHAR(500),
    "extractedDetails" JSONB,
    "status" VARCHAR(50) NOT NULL DEFAULT 'CONFIRMED',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "dealer_payment_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "vendorId" UUID NOT NULL,
    "paymentType" VARCHAR(50) NOT NULL DEFAULT 'BANK',
    "amount" DECIMAL(18,2) NOT NULL,
    "paymentDate" TIMESTAMPTZ(6) NOT NULL,
    "bankName" VARCHAR(100),
    "referenceNumber" VARCHAR(100),
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vendor_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warehouse_stocks" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "itemType" VARCHAR(50) NOT NULL,
    "rawMaterialId" UUID,
    "packingMaterialId" UUID,
    "finishedProductId" UUID,
    "quantityOnHand" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "averageCost" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "lastUpdated" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warehouse_stocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_ledger_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "transactionType" VARCHAR(50) NOT NULL,
    "referenceId" VARCHAR(100) NOT NULL,
    "referenceNumber" VARCHAR(100) NOT NULL,
    "itemType" VARCHAR(50) NOT NULL,
    "rawMaterialId" UUID,
    "packingMaterialId" UUID,
    "finishedProductId" UUID,
    "quantityChange" DECIMAL(18,4) NOT NULL,
    "quantityAfter" DECIMAL(18,4) NOT NULL,
    "unitCost" DECIMAL(18,4),
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purchaseInvoiceId" UUID,
    "purchaseReturnId" UUID,
    "salesInvoiceId" UUID,
    "salesReturnId" UUID,

    CONSTRAINT "stock_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "dealer_ledger_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "dealerId" UUID NOT NULL,
    "entryType" VARCHAR(50) NOT NULL,
    "referenceId" VARCHAR(100) NOT NULL,
    "voucherNumber" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "runningBalance" DECIMAL(18,2) NOT NULL,
    "entryDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "salesInvoiceId" UUID,
    "dealerPaymentId" UUID,
    "salesReturnId" UUID,
    "provisionalReceiptAllocationId" UUID,
    "sourceType" VARCHAR(50),
    "sourceId" VARCHAR(100),
    "sourceNumber" VARCHAR(100),

    CONSTRAINT "dealer_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_ledger_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "vendorId" UUID NOT NULL,
    "entryType" VARCHAR(50) NOT NULL,
    "referenceId" VARCHAR(100) NOT NULL,
    "voucherNumber" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "runningBalance" DECIMAL(18,2) NOT NULL,
    "entryDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "purchaseInvoiceId" UUID,
    "vendorPaymentId" UUID,
    "purchaseReturnId" UUID,
    "sourceType" VARCHAR(50),
    "sourceId" VARCHAR(100),
    "sourceNumber" VARCHAR(100),

    CONSTRAINT "vendor_ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gate_passes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "gatePassNumber" VARCHAR(50) NOT NULL,
    "passType" VARCHAR(50) NOT NULL DEFAULT 'INWARD',
    "vehicleNo" VARCHAR(50),
    "driverName" VARCHAR(100),
    "driverPhone" VARCHAR(50),
    "transporter" VARCHAR(100),
    "vendorId" UUID,
    "dealerId" UUID,
    "purchaseInvoiceId" UUID,
    "salesInvoiceId" UUID,
    "date" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" VARCHAR(50) NOT NULL DEFAULT 'VERIFIED',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "gate_passes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gate_pass_items" (
    "id" UUID NOT NULL,
    "gatePassId" UUID NOT NULL,
    "description" VARCHAR(255) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "uom" VARCHAR(50),
    "notes" TEXT,

    CONSTRAINT "gate_pass_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_extractions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "documentType" VARCHAR(50) NOT NULL,
    "fileName" VARCHAR(255) NOT NULL,
    "fileUrl" VARCHAR(500) NOT NULL,
    "extractedData" JSONB NOT NULL,
    "matchedEntityId" VARCHAR(100),
    "status" VARCHAR(50) NOT NULL DEFAULT 'PROCESSED',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_rate_lists" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "finishedProductId" UUID NOT NULL,
    "phase" "PricingPhase" NOT NULL DEFAULT 'CASH',
    "baseRate" DECIMAL(18,4) NOT NULL,
    "cashDiscountPercent" DECIMAL(8,2) NOT NULL DEFAULT 0,
    "minAllowedRate" DECIMAL(18,4),
    "effectiveDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "product_rate_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_authority_limits" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "roleCode" VARCHAR(50) NOT NULL,
    "maxDiscountPct" DECIMAL(8,2) NOT NULL,
    "canSetNetRate" BOOLEAN NOT NULL DEFAULT false,
    "canApplySpecialRate" BOOLEAN NOT NULL DEFAULT false,
    "canApproveOwnOverride" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT true,
    "companyScope" VARCHAR(100) DEFAULT 'COMPANY',
    "effectiveDate" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pricing_authority_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheme_types" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "defaultShortCode" VARCHAR(50),
    "description" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "isPredefined" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "scheme_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheme_payment_types" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "isPredefined" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "scheme_payment_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_lists" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "category" VARCHAR(100) NOT NULL DEFAULT 'SEASONAL',
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "schemeId" UUID,
    "schemeShortCode" VARCHAR(50),
    "schemeName" VARCHAR(200),
    "isMobileVisible" BOOLEAN NOT NULL DEFAULT true,
    "isMobileSelectable" BOOLEAN NOT NULL DEFAULT true,
    "isInternalOnly" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "createdById" VARCHAR(100),
    "approvedById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rate_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_list_versions" (
    "id" UUID NOT NULL,
    "rateListId" UUID NOT NULL,
    "versionNumber" INTEGER NOT NULL DEFAULT 1,
    "effectiveFrom" TIMESTAMPTZ(6) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(6),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdById" VARCHAR(100),
    "approvedById" VARCHAR(100),
    "approvedAt" TIMESTAMPTZ(6),
    "publishedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rate_list_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_list_items" (
    "id" UUID NOT NULL,
    "rateListVersionId" UUID NOT NULL,
    "finishedProductId" UUID NOT NULL,
    "packSizeId" UUID,
    "baseRate" DECIMAL(18,4) NOT NULL,
    "unit" VARCHAR(50) DEFAULT 'BAG',
    "discountType" VARCHAR(50) DEFAULT 'PERCENTAGE',
    "discountValue" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "discountPercent" DECIMAL(8,2) DEFAULT 0,
    "schemeRate" DECIMAL(18,4),
    "rateType" VARCHAR(50) DEFAULT 'DIRECT',
    "fixedNetRate" DECIMAL(18,4),
    "minAllowedRate" DECIMAL(18,4),
    "quantityFrom" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "quantityTo" DECIMAL(18,4),
    "freeQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "commercialCondition" VARCHAR(255),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "rate_list_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pricing_schemes" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "schemeTypeId" UUID,
    "schemeTypeCode" VARCHAR(50),
    "code" VARCHAR(50) NOT NULL,
    "shortCode" VARCHAR(50),
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "schemeType" VARCHAR(50) NOT NULL DEFAULT 'CASH_DISCOUNT',
    "calculationMethod" VARCHAR(50) NOT NULL DEFAULT 'ADDITIVE',
    "discountComponents" JSONB,
    "baseRateListId" UUID,
    "paidQuantity" DECIMAL(18,4) DEFAULT 0,
    "freeQuantity" DECIMAL(18,4) DEFAULT 0,
    "minQuantity" DECIMAL(18,4) DEFAULT 0,
    "maxQuantity" DECIMAL(18,4),
    "applicableDealerTier" VARCHAR(50) DEFAULT 'ALL',
    "paymentTerm" VARCHAR(50) DEFAULT 'ANY',
    "paymentType" VARCHAR(50) DEFAULT 'CASH',
    "paymentTypes" JSONB,
    "startDate" TIMESTAMPTZ(6),
    "endDate" TIMESTAMPTZ(6),
    "collectionStartDate" TIMESTAMPTZ(6),
    "collectionEndDate" TIMESTAMPTZ(6),
    "invoiceStartDate" TIMESTAMPTZ(6),
    "invoiceEndDate" TIMESTAMPTZ(6),
    "discountPct" DECIMAL(8,2),
    "defaultDiscountPct" DECIMAL(8,2),
    "additionalBookingPct" DECIMAL(8,2),
    "cashDiscountPct" DECIMAL(8,2),
    "effectiveFrom" TIMESTAMPTZ(6) NOT NULL,
    "effectiveTo" TIMESTAMPTZ(6),
    "isMobileVisible" BOOLEAN NOT NULL DEFAULT true,
    "isMobileSelectable" BOOLEAN NOT NULL DEFAULT true,
    "isInternalOnly" BOOLEAN NOT NULL DEFAULT false,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdById" VARCHAR(100),
    "approvedById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "pricing_schemes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID,
    "accountCode" VARCHAR(50) NOT NULL,
    "accountName" VARCHAR(200) NOT NULL,
    "accountType" VARCHAR(50) NOT NULL,
    "category" VARCHAR(100) NOT NULL,
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "currentBalance" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "entryNumber" VARCHAR(50) NOT NULL,
    "entryDate" TIMESTAMPTZ(6) NOT NULL,
    "sourceType" VARCHAR(50) NOT NULL,
    "sourceId" UUID,
    "referenceNumber" VARCHAR(100),
    "description" TEXT,
    "totalDebit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "totalCredit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "isBalanced" BOOLEAN NOT NULL DEFAULT true,
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entry_lines" (
    "id" UUID NOT NULL,
    "journalEntryId" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "debit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "description" TEXT,
    "dealerId" UUID,
    "vendorId" UUID,
    "salesOfficerId" UUID,
    "regionId" UUID,
    "zoneId" UUID,
    "territoryId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_entries" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "expenseDate" TIMESTAMPTZ(6) NOT NULL,
    "expenseAccountId" UUID NOT NULL,
    "paymentAccountId" UUID NOT NULL,
    "paymentMethod" VARCHAR(50) NOT NULL DEFAULT 'BANK',
    "amount" DECIMAL(18,2) NOT NULL,
    "taxAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "payee" VARCHAR(200),
    "referenceNumber" VARCHAR(100),
    "category" VARCHAR(100),
    "description" TEXT,
    "regionId" UUID,
    "zoneId" UUID,
    "territoryId" UUID,
    "employeeId" UUID,
    "isEmployeeCost" BOOLEAN NOT NULL DEFAULT true,
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'APPROVED',
    "approvedById" VARCHAR(100),
    "approvedAt" TIMESTAMPTZ(6),
    "overrideReason" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expense_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_limits" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "level" VARCHAR(50) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "creditLimit" DECIMAL(18,2) NOT NULL,
    "maxCreditPercentage" DECIMAL(5,2) DEFAULT 20.00,
    "creditControlMode" VARCHAR(50) NOT NULL DEFAULT 'BOTH',
    "effectiveFrom" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(6),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "approvalAuthority" VARCHAR(100),
    "nearLimitThresholdPercent" DECIMAL(5,2) NOT NULL DEFAULT 85.00,
    "notes" TEXT,
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_override_requests" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "salesOrderId" UUID NOT NULL,
    "level" VARCHAR(50) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "entityName" VARCHAR(200) NOT NULL,
    "currentLimit" DECIMAL(18,2) NOT NULL,
    "currentExposure" DECIMAL(18,2) NOT NULL,
    "orderAmount" DECIMAL(18,2) NOT NULL,
    "projectedExposure" DECIMAL(18,2) NOT NULL,
    "exceededAmount" DECIMAL(18,2) NOT NULL,
    "currentSales" DECIMAL(18,2) DEFAULT 0,
    "currentCreditPercent" DECIMAL(5,2) DEFAULT 0,
    "projectedCreditPercent" DECIMAL(5,2) DEFAULT 0,
    "maxCreditPercent" DECIMAL(5,2) DEFAULT 20.00,
    "creditLockStatus" VARCHAR(50) DEFAULT 'CREDIT_LOCK',
    "requestedById" VARCHAR(100),
    "reason" TEXT NOT NULL,
    "status" VARCHAR(50) NOT NULL DEFAULT 'PENDING',
    "approvedById" VARCHAR(100),
    "approvedAt" TIMESTAMPTZ(6),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "credit_override_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_targets" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "level" VARCHAR(50) NOT NULL,
    "entityId" VARCHAR(100) NOT NULL,
    "periodYear" INTEGER NOT NULL,
    "periodMonth" INTEGER NOT NULL,
    "targetAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "targetQuantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "targetType" VARCHAR(50) NOT NULL DEFAULT 'REVENUE',
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sales_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "vehicleNumber" VARCHAR(50) NOT NULL,
    "companyName" VARCHAR(200),
    "vehicleModel" VARCHAR(100) NOT NULL,
    "registrationYear" INTEGER NOT NULL,
    "engineNumber" VARCHAR(100),
    "chassisNumber" VARCHAR(100),
    "status" VARCHAR(50) NOT NULL DEFAULT 'AVAILABLE',
    "currentEmployeeId" UUID,
    "assignmentDate" TIMESTAMPTZ(6),
    "currentLocation" VARCHAR(150) DEFAULT 'Head Office',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_assignments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "assignedById" VARCHAR(100),
    "assignmentDate" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "returnDate" TIMESTAMPTZ(6),
    "returnReason" VARCHAR(255),
    "returnCondition" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_expenses" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "vehicleId" UUID NOT NULL,
    "employeeId" UUID,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "expenseType" VARCHAR(50) NOT NULL DEFAULT 'FUEL',
    "expenseDate" TIMESTAMPTZ(6) NOT NULL,
    "fuelStation" VARCHAR(150),
    "quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "rate" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(18,2) NOT NULL,
    "paymentMethod" VARCHAR(50) NOT NULL DEFAULT 'CASH',
    "remarks" TEXT,
    "attachmentUrl" TEXT,
    "expenseEntryId" UUID,
    "journalEntryId" UUID,
    "isEmployeeCost" BOOLEAN NOT NULL DEFAULT false,
    "approvalStatus" VARCHAR(50) NOT NULL DEFAULT 'APPROVED',
    "approvedById" VARCHAR(100),
    "approvedAt" TIMESTAMPTZ(6),
    "overrideReason" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "vehicle_expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salary_payments" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "salaryMonth" VARCHAR(20) NOT NULL,
    "paymentDate" TIMESTAMPTZ(6) NOT NULL,
    "grossSalary" DECIMAL(18,2) NOT NULL,
    "adjustments" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "netPaid" DECIMAL(18,2) NOT NULL,
    "paymentMethod" VARCHAR(50) NOT NULL DEFAULT 'BANK',
    "referenceNumber" VARCHAR(100),
    "remarks" TEXT,
    "attachmentUrl" TEXT,
    "expenseEntryId" UUID,
    "journalEntryId" UUID,
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employee_salary_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_transactions" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "voucherNumber" VARCHAR(50) NOT NULL,
    "transactionType" VARCHAR(50) NOT NULL,
    "transactionDate" TIMESTAMPTZ(6) NOT NULL,
    "partyType" VARCHAR(50),
    "partyId" VARCHAR(100),
    "partyName" VARCHAR(200),
    "amount" DECIMAL(18,2) NOT NULL,
    "paymentMethod" VARCHAR(50) NOT NULL,
    "accountId" UUID NOT NULL,
    "contraAccountId" UUID NOT NULL,
    "bankName" VARCHAR(100),
    "branchName" VARCHAR(100),
    "referenceNumber" VARCHAR(100),
    "remarks" TEXT,
    "attachmentUrl" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "journalEntryId" UUID,
    "bankAccountId" UUID,
    "mainDivision" VARCHAR(50),
    "expenseHeadId" UUID,
    "expenseSubCategoryId" UUID,
    "expenseItemId" UUID,
    "headName" VARCHAR(150),
    "subCategoryName" VARCHAR(150),
    "expenseItemName" VARCHAR(150),
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "financial_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provisional_receipts" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "prNumber" VARCHAR(50) NOT NULL,
    "receiptDate" TIMESTAMPTZ(6) NOT NULL,
    "issueDate" TIMESTAMPTZ(6) NOT NULL,
    "name" VARCHAR(150),
    "receivedFrom" VARCHAR(200) NOT NULL,
    "partyDealerId" UUID,
    "partyCode" VARCHAR(50),
    "address" TEXT,
    "salesOfficerId" UUID,
    "regionId" UUID,
    "territoryId" UUID,
    "paymentMethod" VARCHAR(50) NOT NULL,
    "paymentReferenceNumber" VARCHAR(100),
    "bankName" VARCHAR(100),
    "branchName" VARCHAR(100),
    "totalAmount" DECIMAL(18,2) NOT NULL,
    "totalAmountInWords" VARCHAR(255),
    "allocatedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "unallocatedAmount" DECIMAL(18,2) NOT NULL,
    "allocationStatus" VARCHAR(50) NOT NULL DEFAULT 'UNALLOCATED',
    "status" VARCHAR(50) NOT NULL DEFAULT 'DRAFT',
    "remarks" TEXT,
    "attachmentUrl" TEXT,
    "journalEntryId" UUID,
    "bankAccountId" UUID,
    "createdById" VARCHAR(100),
    "postedById" VARCHAR(100),
    "postedAt" TIMESTAMPTZ(6),
    "reversedById" VARCHAR(100),
    "reversedAt" TIMESTAMPTZ(6),
    "reversalReason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "provisional_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provisional_receipt_products" (
    "id" UUID NOT NULL,
    "provisionalReceiptId" UUID NOT NULL,
    "srNo" INTEGER NOT NULL,
    "finishedProductId" UUID,
    "productName" VARCHAR(200) NOT NULL,
    "packSize" VARCHAR(100) NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "policyRate" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provisional_receipt_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "provisional_receipt_allocations" (
    "id" UUID NOT NULL,
    "provisionalReceiptId" UUID NOT NULL,
    "dealerId" UUID NOT NULL,
    "partyCode" VARCHAR(50),
    "dealerName" VARCHAR(200),
    "regionId" UUID,
    "territoryId" UUID,
    "allocatedAmount" DECIMAL(18,2) NOT NULL,
    "reference" VARCHAR(100),
    "remarks" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'POSTED',
    "dealerLedgerEntryId" UUID,
    "journalEntryId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "provisional_receipt_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_cost_policies" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID,
    "roleScope" VARCHAR(50) NOT NULL DEFAULT 'SALES_OFFICER',
    "maximumCostPercentage" DECIMAL(5,2) NOT NULL DEFAULT 13.00,
    "nearLimitThresholdPercent" DECIMAL(5,2) NOT NULL DEFAULT 85.00,
    "blockingAction" VARCHAR(50) NOT NULL DEFAULT 'APPROVAL_REQUIRED',
    "effectiveFrom" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" TIMESTAMPTZ(6),
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "notes" TEXT,
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "employee_cost_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_category_policies" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "categoryKey" VARCHAR(100) NOT NULL,
    "categoryName" VARCHAR(200) NOT NULL,
    "isEmployeeCost" BOOLEAN NOT NULL DEFAULT true,
    "isAssetExpense" BOOLEAN NOT NULL DEFAULT false,
    "description" TEXT,
    "status" VARCHAR(50) NOT NULL DEFAULT 'ACTIVE',
    "createdById" VARCHAR(100),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expense_category_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_expense_audits" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "expenseType" VARCHAR(50) NOT NULL,
    "expenseId" UUID,
    "voucherNumber" VARCHAR(50),
    "currentSales" DECIMAL(18,2) NOT NULL,
    "currentCost" DECIMAL(18,2) NOT NULL,
    "currentCostPercentage" DECIMAL(5,2) NOT NULL,
    "maximumPercentage" DECIMAL(5,2) NOT NULL,
    "requestedAmount" DECIMAL(18,2) NOT NULL,
    "projectedCost" DECIMAL(18,2) NOT NULL,
    "projectedCostPercentage" DECIMAL(5,2) NOT NULL,
    "decision" VARCHAR(50) NOT NULL,
    "approvedById" VARCHAR(100),
    "approvedAt" TIMESTAMPTZ(6),
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_expense_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "bankName" VARCHAR(100) NOT NULL,
    "accountTitle" VARCHAR(200) NOT NULL,
    "accountNumber" VARCHAR(100) NOT NULL,
    "branchName" VARCHAR(150),
    "branchCode" VARCHAR(50),
    "iban" VARCHAR(50),
    "swiftCode" VARCHAR(50),
    "currency" VARCHAR(10) NOT NULL DEFAULT 'PKR',
    "openingBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "currentBalance" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "glAccountId" UUID,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "notes" TEXT,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_heads" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "mainDivision" VARCHAR(50) NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "glAccountId" UUID,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expense_heads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_sub_categories" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "expenseHeadId" UUID NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expense_sub_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_items" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "companyId" UUID NOT NULL,
    "expenseHeadId" UUID NOT NULL,
    "subCategoryId" UUID,
    "code" VARCHAR(50) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "expense_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "platform_tenants_code_key" ON "platform_tenants"("code");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_code_key" ON "organizations"("code");

-- CreateIndex
CREATE INDEX "organizations_tenantId_idx" ON "organizations"("tenantId");

-- CreateIndex
CREATE INDEX "companies_organizationId_idx" ON "companies"("organizationId");

-- CreateIndex
CREATE INDEX "companies_parentCompanyId_idx" ON "companies"("parentCompanyId");

-- CreateIndex
CREATE UNIQUE INDEX "companies_organizationId_code_key" ON "companies"("organizationId", "code");

-- CreateIndex
CREATE INDEX "plants_companyId_idx" ON "plants"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "plants_companyId_code_key" ON "plants"("companyId", "code");

-- CreateIndex
CREATE INDEX "branches_companyId_idx" ON "branches"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "branches_companyId_code_key" ON "branches"("companyId", "code");

-- CreateIndex
CREATE INDEX "departments_companyId_idx" ON "departments"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "departments_companyId_code_key" ON "departments"("companyId", "code");

-- CreateIndex
CREATE INDEX "warehouses_companyId_idx" ON "warehouses"("companyId");

-- CreateIndex
CREATE INDEX "warehouses_plantId_idx" ON "warehouses"("plantId");

-- CreateIndex
CREATE INDEX "warehouses_branchId_idx" ON "warehouses"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "warehouses_companyId_code_key" ON "warehouses"("companyId", "code");

-- CreateIndex
CREATE INDEX "regions_companyId_idx" ON "regions"("companyId");

-- CreateIndex
CREATE INDEX "regions_managerId_idx" ON "regions"("managerId");

-- CreateIndex
CREATE UNIQUE INDEX "regions_companyId_code_key" ON "regions"("companyId", "code");

-- CreateIndex
CREATE INDEX "zones_regionId_idx" ON "zones"("regionId");

-- CreateIndex
CREATE INDEX "zones_managerId_idx" ON "zones"("managerId");

-- CreateIndex
CREATE UNIQUE INDEX "zones_regionId_code_key" ON "zones"("regionId", "code");

-- CreateIndex
CREATE INDEX "territories_zoneId_idx" ON "territories"("zoneId");

-- CreateIndex
CREATE INDEX "territories_managerId_idx" ON "territories"("managerId");

-- CreateIndex
CREATE UNIQUE INDEX "territories_zoneId_code_key" ON "territories"("zoneId", "code");

-- CreateIndex
CREATE INDEX "employees_organizationId_idx" ON "employees"("organizationId");

-- CreateIndex
CREATE INDEX "employees_companyId_idx" ON "employees"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "employees_companyId_employeeCode_key" ON "employees"("companyId", "employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_organizationId_idx" ON "users"("organizationId");

-- CreateIndex
CREATE INDEX "users_companyId_idx" ON "users"("companyId");

-- CreateIndex
CREATE INDEX "users_email_idx" ON "users"("email");

-- CreateIndex
CREATE INDEX "roles_organizationId_idx" ON "roles"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "roles_organizationId_code_key" ON "roles"("organizationId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");

-- CreateIndex
CREATE INDEX "permissions_resource_action_idx" ON "permissions"("resource", "action");

-- CreateIndex
CREATE INDEX "role_permissions_roleId_idx" ON "role_permissions"("roleId");

-- CreateIndex
CREATE INDEX "role_permissions_permissionId_idx" ON "role_permissions"("permissionId");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_roleId_permissionId_key" ON "role_permissions"("roleId", "permissionId");

-- CreateIndex
CREATE INDEX "user_roles_userId_idx" ON "user_roles"("userId");

-- CreateIndex
CREATE INDEX "user_roles_roleId_idx" ON "user_roles"("roleId");

-- CreateIndex
CREATE INDEX "user_roles_companyId_idx" ON "user_roles"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "user_roles_userId_roleId_key" ON "user_roles"("userId", "roleId");

-- CreateIndex
CREATE UNIQUE INDEX "user_sessions_tokenHash_key" ON "user_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "user_sessions_userId_idx" ON "user_sessions"("userId");

-- CreateIndex
CREATE INDEX "user_sessions_tokenHash_idx" ON "user_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "user_sessions_expiresAt_idx" ON "user_sessions"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_tokenHash_key" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_userId_idx" ON "password_reset_tokens"("userId");

-- CreateIndex
CREATE INDEX "password_reset_tokens_tokenHash_idx" ON "password_reset_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "audit_logs_organizationId_createdAt_idx" ON "audit_logs"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_companyId_createdAt_idx" ON "audit_logs"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_resource_resourceId_idx" ON "audit_logs"("resource", "resourceId");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_correlationId_idx" ON "audit_logs"("correlationId");

-- CreateIndex
CREATE INDEX "domain_event_outbox_status_nextRetryAt_createdAt_idx" ON "domain_event_outbox"("status", "nextRetryAt", "createdAt");

-- CreateIndex
CREATE INDEX "domain_event_outbox_organizationId_idx" ON "domain_event_outbox"("organizationId");

-- CreateIndex
CREATE INDEX "domain_event_outbox_correlationId_idx" ON "domain_event_outbox"("correlationId");

-- CreateIndex
CREATE INDEX "idempotency_records_expiresAt_idx" ON "idempotency_records"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "idempotency_records_organizationId_key_key" ON "idempotency_records"("organizationId", "key");

-- CreateIndex
CREATE INDEX "document_sequences_organizationId_idx" ON "document_sequences"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "document_sequences_companyId_documentType_fiscalYear_key" ON "document_sequences"("companyId", "documentType", "fiscalYear");

-- CreateIndex
CREATE INDEX "system_settings_key_idx" ON "system_settings"("key");

-- CreateIndex
CREATE UNIQUE INDEX "system_settings_scope_key_scopeId_key" ON "system_settings"("scope", "key", "scopeId");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flags_key_key" ON "feature_flags"("key");

-- CreateIndex
CREATE INDEX "feature_flag_overrides_flagId_idx" ON "feature_flag_overrides"("flagId");

-- CreateIndex
CREATE UNIQUE INDEX "feature_flag_overrides_flagId_organizationId_companyId_key" ON "feature_flag_overrides"("flagId", "organizationId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "file_metadata_storageKey_key" ON "file_metadata"("storageKey");

-- CreateIndex
CREATE INDEX "file_metadata_organizationId_entityType_entityId_idx" ON "file_metadata"("organizationId", "entityType", "entityId");

-- CreateIndex
CREATE INDEX "file_metadata_companyId_idx" ON "file_metadata"("companyId");

-- CreateIndex
CREATE INDEX "file_metadata_uploadedById_idx" ON "file_metadata"("uploadedById");

-- CreateIndex
CREATE INDEX "approval_rules_organizationId_documentType_idx" ON "approval_rules"("organizationId", "documentType");

-- CreateIndex
CREATE INDEX "approval_requests_organizationId_status_idx" ON "approval_requests"("organizationId", "status");

-- CreateIndex
CREATE INDEX "approval_requests_companyId_idx" ON "approval_requests"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_documentType_documentId_key" ON "approval_requests"("documentType", "documentId");

-- CreateIndex
CREATE INDEX "approval_history_requestId_idx" ON "approval_history"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_code_key" ON "notification_templates"("code");

-- CreateIndex
CREATE INDEX "notification_queue_items_status_createdAt_idx" ON "notification_queue_items"("status", "createdAt");

-- CreateIndex
CREATE INDEX "notification_queue_items_recipientId_idx" ON "notification_queue_items"("recipientId");

-- CreateIndex
CREATE INDEX "user_notifications_userId_isRead_createdAt_idx" ON "user_notifications"("userId", "isRead", "createdAt");

-- CreateIndex
CREATE INDEX "vendors_organizationId_status_idx" ON "vendors"("organizationId", "status");

-- CreateIndex
CREATE INDEX "vendors_companyId_vendorType_idx" ON "vendors"("companyId", "vendorType");

-- CreateIndex
CREATE UNIQUE INDEX "vendors_companyId_code_key" ON "vendors"("companyId", "code");

-- CreateIndex
CREATE INDEX "vendor_documents_vendorId_idx" ON "vendor_documents"("vendorId");

-- CreateIndex
CREATE INDEX "purchase_requisitions_organizationId_status_idx" ON "purchase_requisitions"("organizationId", "status");

-- CreateIndex
CREATE INDEX "purchase_requisitions_companyId_requiredDate_idx" ON "purchase_requisitions"("companyId", "requiredDate");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_requisitions_companyId_prNumber_key" ON "purchase_requisitions"("companyId", "prNumber");

-- CreateIndex
CREATE INDEX "purchase_requisition_items_prId_idx" ON "purchase_requisition_items"("prId");

-- CreateIndex
CREATE INDEX "purchase_requisition_items_materialId_idx" ON "purchase_requisition_items"("materialId");

-- CreateIndex
CREATE INDEX "request_for_quotations_organizationId_status_idx" ON "request_for_quotations"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "request_for_quotations_companyId_rfqNumber_key" ON "request_for_quotations"("companyId", "rfqNumber");

-- CreateIndex
CREATE INDEX "rfq_vendors_vendorId_idx" ON "rfq_vendors"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "rfq_vendors_rfqId_vendorId_key" ON "rfq_vendors"("rfqId", "vendorId");

-- CreateIndex
CREATE INDEX "vendor_quotations_organizationId_status_idx" ON "vendor_quotations"("organizationId", "status");

-- CreateIndex
CREATE INDEX "vendor_quotations_vendorId_idx" ON "vendor_quotations"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_quotations_rfqId_vendorId_quotationNumber_key" ON "vendor_quotations"("rfqId", "vendorId", "quotationNumber");

-- CreateIndex
CREATE INDEX "vendor_quotation_items_quotationId_idx" ON "vendor_quotation_items"("quotationId");

-- CreateIndex
CREATE INDEX "purchase_orders_organizationId_status_idx" ON "purchase_orders"("organizationId", "status");

-- CreateIndex
CREATE INDEX "purchase_orders_vendorId_idx" ON "purchase_orders"("vendorId");

-- CreateIndex
CREATE INDEX "purchase_orders_companyId_createdAt_idx" ON "purchase_orders"("companyId", "createdAt");

-- CreateIndex
CREATE INDEX "purchase_orders_companyId_orderDate_idx" ON "purchase_orders"("companyId", "orderDate");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_companyId_poNumber_key" ON "purchase_orders"("companyId", "poNumber");

-- CreateIndex
CREATE INDEX "purchase_order_items_poId_idx" ON "purchase_order_items"("poId");

-- CreateIndex
CREATE INDEX "purchase_order_items_materialId_idx" ON "purchase_order_items"("materialId");

-- CreateIndex
CREATE INDEX "goods_receipt_notes_organizationId_status_idx" ON "goods_receipt_notes"("organizationId", "status");

-- CreateIndex
CREATE INDEX "goods_receipt_notes_poId_idx" ON "goods_receipt_notes"("poId");

-- CreateIndex
CREATE INDEX "goods_receipt_notes_vendorId_idx" ON "goods_receipt_notes"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_notes_companyId_grnNumber_key" ON "goods_receipt_notes"("companyId", "grnNumber");

-- CreateIndex
CREATE INDEX "goods_receipt_note_items_grnId_idx" ON "goods_receipt_note_items"("grnId");

-- CreateIndex
CREATE INDEX "goods_receipt_note_items_materialId_idx" ON "goods_receipt_note_items"("materialId");

-- CreateIndex
CREATE INDEX "vendor_performances_companyId_overallRating_idx" ON "vendor_performances"("companyId", "overallRating");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_performances_vendorId_companyId_key" ON "vendor_performances"("vendorId", "companyId");

-- CreateIndex
CREATE INDEX "units_of_measure_organizationId_idx" ON "units_of_measure"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "units_of_measure_organizationId_code_key" ON "units_of_measure"("organizationId", "code");

-- CreateIndex
CREATE INDEX "uom_conversions_fromUomId_toUomId_idx" ON "uom_conversions"("fromUomId", "toUomId");

-- CreateIndex
CREATE INDEX "uom_conversions_organizationId_idx" ON "uom_conversions"("organizationId");

-- CreateIndex
CREATE INDEX "material_categories_organizationId_idx" ON "material_categories"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "material_categories_organizationId_code_key" ON "material_categories"("organizationId", "code");

-- CreateIndex
CREATE INDEX "raw_materials_organizationId_idx" ON "raw_materials"("organizationId");

-- CreateIndex
CREATE INDEX "raw_materials_companyId_idx" ON "raw_materials"("companyId");

-- CreateIndex
CREATE INDEX "raw_materials_categoryId_idx" ON "raw_materials"("categoryId");

-- CreateIndex
CREATE UNIQUE INDEX "raw_materials_companyId_materialCode_key" ON "raw_materials"("companyId", "materialCode");

-- CreateIndex
CREATE INDEX "packing_materials_organizationId_idx" ON "packing_materials"("organizationId");

-- CreateIndex
CREATE INDEX "packing_materials_companyId_idx" ON "packing_materials"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "packing_materials_companyId_materialCode_key" ON "packing_materials"("companyId", "materialCode");

-- CreateIndex
CREATE INDEX "product_categories_organizationId_idx" ON "product_categories"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "product_categories_organizationId_code_key" ON "product_categories"("organizationId", "code");

-- CreateIndex
CREATE INDEX "pack_sizes_organizationId_idx" ON "pack_sizes"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "pack_sizes_organizationId_code_key" ON "pack_sizes"("organizationId", "code");

-- CreateIndex
CREATE INDEX "finished_products_organizationId_idx" ON "finished_products"("organizationId");

-- CreateIndex
CREATE INDEX "finished_products_companyId_idx" ON "finished_products"("companyId");

-- CreateIndex
CREATE INDEX "finished_products_packagingMaterialId_idx" ON "finished_products"("packagingMaterialId");

-- CreateIndex
CREATE UNIQUE INDEX "finished_products_companyId_productCode_key" ON "finished_products"("companyId", "productCode");

-- CreateIndex
CREATE INDEX "product_batches_organizationId_idx" ON "product_batches"("organizationId");

-- CreateIndex
CREATE INDEX "product_batches_companyId_idx" ON "product_batches"("companyId");

-- CreateIndex
CREATE INDEX "product_batches_finishedProductId_idx" ON "product_batches"("finishedProductId");

-- CreateIndex
CREATE INDEX "product_batches_batchNumber_idx" ON "product_batches"("batchNumber");

-- CreateIndex
CREATE INDEX "product_batches_isActive_idx" ON "product_batches"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "product_batches_finishedProductId_batchNumber_key" ON "product_batches"("finishedProductId", "batchNumber");

-- CreateIndex
CREATE INDEX "product_costings_finishedProductId_idx" ON "product_costings"("finishedProductId");

-- CreateIndex
CREATE INDEX "product_costings_companyId_status_idx" ON "product_costings"("companyId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_costings_companyId_finishedProductId_version_key" ON "product_costings"("companyId", "finishedProductId", "version");

-- CreateIndex
CREATE INDEX "product_costing_material_lines_costingId_idx" ON "product_costing_material_lines"("costingId");

-- CreateIndex
CREATE INDEX "product_costing_material_lines_rawMaterialId_idx" ON "product_costing_material_lines"("rawMaterialId");

-- CreateIndex
CREATE INDEX "product_costing_packaging_lines_costingId_idx" ON "product_costing_packaging_lines"("costingId");

-- CreateIndex
CREATE INDEX "product_costing_packaging_lines_packingMaterialId_idx" ON "product_costing_packaging_lines"("packingMaterialId");

-- CreateIndex
CREATE INDEX "warehouse_locations_warehouseId_idx" ON "warehouse_locations"("warehouseId");

-- CreateIndex
CREATE INDEX "warehouse_locations_parentLocationId_idx" ON "warehouse_locations"("parentLocationId");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_locations_warehouseId_locationCode_key" ON "warehouse_locations"("warehouseId", "locationCode");

-- CreateIndex
CREATE INDEX "production_lines_companyId_idx" ON "production_lines"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "production_lines_companyId_lineCode_key" ON "production_lines"("companyId", "lineCode");

-- CreateIndex
CREATE INDEX "shifts_companyId_idx" ON "shifts"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_companyId_shiftCode_key" ON "shifts"("companyId", "shiftCode");

-- CreateIndex
CREATE INDEX "qc_specifications_organizationId_idx" ON "qc_specifications"("organizationId");

-- CreateIndex
CREATE INDEX "qc_specifications_companyId_idx" ON "qc_specifications"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "qc_specifications_companyId_code_version_key" ON "qc_specifications"("companyId", "code", "version");

-- CreateIndex
CREATE INDEX "qc_parameters_specificationId_idx" ON "qc_parameters"("specificationId");

-- CreateIndex
CREATE INDEX "formula_boms_organizationId_idx" ON "formula_boms"("organizationId");

-- CreateIndex
CREATE INDEX "formula_boms_companyId_idx" ON "formula_boms"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "formula_boms_companyId_formulaCode_version_key" ON "formula_boms"("companyId", "formulaCode", "version");

-- CreateIndex
CREATE INDEX "formula_bom_components_formulaId_idx" ON "formula_bom_components"("formulaId");

-- CreateIndex
CREATE INDEX "payment_terms_companyId_idx" ON "payment_terms"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_terms_companyId_code_key" ON "payment_terms"("companyId", "code");

-- CreateIndex
CREATE INDEX "tax_categories_companyId_idx" ON "tax_categories"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "tax_categories_companyId_code_effectiveFrom_key" ON "tax_categories"("companyId", "code", "effectiveFrom");

-- CreateIndex
CREATE INDEX "intercompany_pricing_rules_organizationId_idx" ON "intercompany_pricing_rules"("organizationId");

-- CreateIndex
CREATE INDEX "intercompany_pricing_rules_sourceCompanyId_targetCompanyId_idx" ON "intercompany_pricing_rules"("sourceCompanyId", "targetCompanyId");

-- CreateIndex
CREATE INDEX "reason_codes_organizationId_category_idx" ON "reason_codes"("organizationId", "category");

-- CreateIndex
CREATE UNIQUE INDEX "reason_codes_organizationId_category_code_key" ON "reason_codes"("organizationId", "category", "code");

-- CreateIndex
CREATE INDEX "dealers_organizationId_idx" ON "dealers"("organizationId");

-- CreateIndex
CREATE INDEX "dealers_companyId_idx" ON "dealers"("companyId");

-- CreateIndex
CREATE INDEX "dealers_territoryId_idx" ON "dealers"("territoryId");

-- CreateIndex
CREATE INDEX "dealers_assignedFieldOfficerId_idx" ON "dealers"("assignedFieldOfficerId");

-- CreateIndex
CREATE UNIQUE INDEX "dealers_companyId_code_key" ON "dealers"("companyId", "code");

-- CreateIndex
CREATE INDEX "sales_officer_dealer_assignments_userId_idx" ON "sales_officer_dealer_assignments"("userId");

-- CreateIndex
CREATE INDEX "sales_officer_dealer_assignments_dealerId_idx" ON "sales_officer_dealer_assignments"("dealerId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_officer_dealer_assignments_userId_dealerId_key" ON "sales_officer_dealer_assignments"("userId", "dealerId");

-- CreateIndex
CREATE INDEX "dealer_assignment_history_dealerId_idx" ON "dealer_assignment_history"("dealerId");

-- CreateIndex
CREATE INDEX "dealer_assignment_history_salesOfficerId_idx" ON "dealer_assignment_history"("salesOfficerId");

-- CreateIndex
CREATE INDEX "dealer_assignment_history_territoryId_idx" ON "dealer_assignment_history"("territoryId");

-- CreateIndex
CREATE INDEX "dealer_assignment_history_effectiveFrom_effectiveTo_idx" ON "dealer_assignment_history"("effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE INDEX "user_market_assignments_organizationId_idx" ON "user_market_assignments"("organizationId");

-- CreateIndex
CREATE INDEX "user_market_assignments_companyId_idx" ON "user_market_assignments"("companyId");

-- CreateIndex
CREATE INDEX "user_market_assignments_userId_idx" ON "user_market_assignments"("userId");

-- CreateIndex
CREATE INDEX "user_market_assignments_employeeId_idx" ON "user_market_assignments"("employeeId");

-- CreateIndex
CREATE INDEX "user_market_assignments_regionId_idx" ON "user_market_assignments"("regionId");

-- CreateIndex
CREATE INDEX "user_market_assignments_zoneId_idx" ON "user_market_assignments"("zoneId");

-- CreateIndex
CREATE INDEX "user_market_assignments_territoryId_idx" ON "user_market_assignments"("territoryId");

-- CreateIndex
CREATE INDEX "user_market_assignments_status_effectiveFrom_effectiveTo_idx" ON "user_market_assignments"("status", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE INDEX "purchase_invoices_organizationId_idx" ON "purchase_invoices"("organizationId");

-- CreateIndex
CREATE INDEX "purchase_invoices_companyId_postingStatus_idx" ON "purchase_invoices"("companyId", "postingStatus");

-- CreateIndex
CREATE INDEX "purchase_invoices_vendorId_idx" ON "purchase_invoices"("vendorId");

-- CreateIndex
CREATE INDEX "purchase_invoices_warehouseId_idx" ON "purchase_invoices"("warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoices_companyId_voucherNumber_key" ON "purchase_invoices"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "purchase_invoice_items_purchaseInvoiceId_idx" ON "purchase_invoice_items"("purchaseInvoiceId");

-- CreateIndex
CREATE INDEX "purchase_invoice_items_rawMaterialId_idx" ON "purchase_invoice_items"("rawMaterialId");

-- CreateIndex
CREATE INDEX "purchase_invoice_items_packingMaterialId_idx" ON "purchase_invoice_items"("packingMaterialId");

-- CreateIndex
CREATE INDEX "purchase_invoice_items_finishedProductId_idx" ON "purchase_invoice_items"("finishedProductId");

-- CreateIndex
CREATE INDEX "purchase_document_attachments_purchaseInvoiceId_idx" ON "purchase_document_attachments"("purchaseInvoiceId");

-- CreateIndex
CREATE INDEX "purchase_returns_organizationId_idx" ON "purchase_returns"("organizationId");

-- CreateIndex
CREATE INDEX "purchase_returns_companyId_idx" ON "purchase_returns"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_returns_companyId_voucherNumber_key" ON "purchase_returns"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "purchase_return_items_purchaseReturnId_idx" ON "purchase_return_items"("purchaseReturnId");

-- CreateIndex
CREATE INDEX "sales_orders_organizationId_idx" ON "sales_orders"("organizationId");

-- CreateIndex
CREATE INDEX "sales_orders_companyId_status_idx" ON "sales_orders"("companyId", "status");

-- CreateIndex
CREATE INDEX "sales_orders_dealerId_idx" ON "sales_orders"("dealerId");

-- CreateIndex
CREATE INDEX "sales_orders_salesOfficerId_idx" ON "sales_orders"("salesOfficerId");

-- CreateIndex
CREATE INDEX "sales_orders_territoryId_idx" ON "sales_orders"("territoryId");

-- CreateIndex
CREATE INDEX "sales_orders_zoneId_idx" ON "sales_orders"("zoneId");

-- CreateIndex
CREATE INDEX "sales_orders_regionId_idx" ON "sales_orders"("regionId");

-- CreateIndex
CREATE INDEX "sales_orders_areaManagerId_idx" ON "sales_orders"("areaManagerId");

-- CreateIndex
CREATE INDEX "sales_orders_businessManagerId_idx" ON "sales_orders"("businessManagerId");

-- CreateIndex
CREATE INDEX "sales_orders_rateListId_idx" ON "sales_orders"("rateListId");

-- CreateIndex
CREATE INDEX "sales_orders_schemeId_idx" ON "sales_orders"("schemeId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_orders_companyId_orderNumber_key" ON "sales_orders"("companyId", "orderNumber");

-- CreateIndex
CREATE INDEX "sales_order_items_salesOrderId_idx" ON "sales_order_items"("salesOrderId");

-- CreateIndex
CREATE INDEX "sales_order_items_finishedProductId_idx" ON "sales_order_items"("finishedProductId");

-- CreateIndex
CREATE INDEX "sales_order_items_rateListId_idx" ON "sales_order_items"("rateListId");

-- CreateIndex
CREATE INDEX "sales_order_items_schemeId_idx" ON "sales_order_items"("schemeId");

-- CreateIndex
CREATE INDEX "sales_invoices_organizationId_idx" ON "sales_invoices"("organizationId");

-- CreateIndex
CREATE INDEX "sales_invoices_companyId_postingStatus_idx" ON "sales_invoices"("companyId", "postingStatus");

-- CreateIndex
CREATE INDEX "sales_invoices_dealerId_idx" ON "sales_invoices"("dealerId");

-- CreateIndex
CREATE INDEX "sales_invoices_salesOfficerId_idx" ON "sales_invoices"("salesOfficerId");

-- CreateIndex
CREATE INDEX "sales_invoices_territoryId_idx" ON "sales_invoices"("territoryId");

-- CreateIndex
CREATE INDEX "sales_invoices_zoneId_idx" ON "sales_invoices"("zoneId");

-- CreateIndex
CREATE INDEX "sales_invoices_areaManagerId_idx" ON "sales_invoices"("areaManagerId");

-- CreateIndex
CREATE INDEX "sales_invoices_regionId_idx" ON "sales_invoices"("regionId");

-- CreateIndex
CREATE INDEX "sales_invoices_businessManagerId_idx" ON "sales_invoices"("businessManagerId");

-- CreateIndex
CREATE INDEX "sales_invoices_postingStatus_isDeliveryChallan_invoiceDate_idx" ON "sales_invoices"("postingStatus", "isDeliveryChallan", "invoiceDate");

-- CreateIndex
CREATE UNIQUE INDEX "sales_invoices_companyId_invoiceNumber_key" ON "sales_invoices"("companyId", "invoiceNumber");

-- CreateIndex
CREATE INDEX "sales_invoice_items_salesInvoiceId_idx" ON "sales_invoice_items"("salesInvoiceId");

-- CreateIndex
CREATE INDEX "sales_invoice_items_finishedProductId_idx" ON "sales_invoice_items"("finishedProductId");

-- CreateIndex
CREATE INDEX "sales_invoice_items_batchId_idx" ON "sales_invoice_items"("batchId");

-- CreateIndex
CREATE INDEX "sales_returns_organizationId_idx" ON "sales_returns"("organizationId");

-- CreateIndex
CREATE INDEX "sales_returns_companyId_idx" ON "sales_returns"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_returns_companyId_voucherNumber_key" ON "sales_returns"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "sales_return_items_salesReturnId_idx" ON "sales_return_items"("salesReturnId");

-- CreateIndex
CREATE INDEX "dealer_payment_receipts_organizationId_idx" ON "dealer_payment_receipts"("organizationId");

-- CreateIndex
CREATE INDEX "dealer_payment_receipts_companyId_idx" ON "dealer_payment_receipts"("companyId");

-- CreateIndex
CREATE INDEX "dealer_payment_receipts_dealerId_idx" ON "dealer_payment_receipts"("dealerId");

-- CreateIndex
CREATE UNIQUE INDEX "dealer_payment_receipts_companyId_receiptNumber_key" ON "dealer_payment_receipts"("companyId", "receiptNumber");

-- CreateIndex
CREATE INDEX "vendor_payments_organizationId_idx" ON "vendor_payments"("organizationId");

-- CreateIndex
CREATE INDEX "vendor_payments_companyId_idx" ON "vendor_payments"("companyId");

-- CreateIndex
CREATE INDEX "vendor_payments_vendorId_idx" ON "vendor_payments"("vendorId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payments_companyId_voucherNumber_key" ON "vendor_payments"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "warehouse_stocks_organizationId_idx" ON "warehouse_stocks"("organizationId");

-- CreateIndex
CREATE INDEX "warehouse_stocks_companyId_idx" ON "warehouse_stocks"("companyId");

-- CreateIndex
CREATE INDEX "warehouse_stocks_warehouseId_idx" ON "warehouse_stocks"("warehouseId");

-- CreateIndex
CREATE UNIQUE INDEX "warehouse_stocks_warehouseId_itemType_rawMaterialId_packing_key" ON "warehouse_stocks"("warehouseId", "itemType", "rawMaterialId", "packingMaterialId", "finishedProductId");

-- CreateIndex
CREATE INDEX "stock_ledger_entries_organizationId_idx" ON "stock_ledger_entries"("organizationId");

-- CreateIndex
CREATE INDEX "stock_ledger_entries_companyId_idx" ON "stock_ledger_entries"("companyId");

-- CreateIndex
CREATE INDEX "stock_ledger_entries_warehouseId_idx" ON "stock_ledger_entries"("warehouseId");

-- CreateIndex
CREATE INDEX "stock_ledger_entries_referenceId_idx" ON "stock_ledger_entries"("referenceId");

-- CreateIndex
CREATE INDEX "dealer_ledger_entries_organizationId_idx" ON "dealer_ledger_entries"("organizationId");

-- CreateIndex
CREATE INDEX "dealer_ledger_entries_companyId_idx" ON "dealer_ledger_entries"("companyId");

-- CreateIndex
CREATE INDEX "dealer_ledger_entries_dealerId_idx" ON "dealer_ledger_entries"("dealerId");

-- CreateIndex
CREATE INDEX "dealer_ledger_entries_sourceId_idx" ON "dealer_ledger_entries"("sourceId");

-- CreateIndex
CREATE INDEX "dealer_ledger_entries_sourceNumber_idx" ON "dealer_ledger_entries"("sourceNumber");

-- CreateIndex
CREATE INDEX "vendor_ledger_entries_organizationId_idx" ON "vendor_ledger_entries"("organizationId");

-- CreateIndex
CREATE INDEX "vendor_ledger_entries_companyId_idx" ON "vendor_ledger_entries"("companyId");

-- CreateIndex
CREATE INDEX "vendor_ledger_entries_vendorId_idx" ON "vendor_ledger_entries"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_ledger_entries_sourceId_idx" ON "vendor_ledger_entries"("sourceId");

-- CreateIndex
CREATE INDEX "vendor_ledger_entries_sourceNumber_idx" ON "vendor_ledger_entries"("sourceNumber");

-- CreateIndex
CREATE INDEX "gate_passes_organizationId_idx" ON "gate_passes"("organizationId");

-- CreateIndex
CREATE INDEX "gate_passes_companyId_idx" ON "gate_passes"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "gate_passes_companyId_gatePassNumber_key" ON "gate_passes"("companyId", "gatePassNumber");

-- CreateIndex
CREATE INDEX "gate_pass_items_gatePassId_idx" ON "gate_pass_items"("gatePassId");

-- CreateIndex
CREATE INDEX "document_extractions_organizationId_idx" ON "document_extractions"("organizationId");

-- CreateIndex
CREATE INDEX "document_extractions_companyId_idx" ON "document_extractions"("companyId");

-- CreateIndex
CREATE INDEX "product_rate_lists_organizationId_idx" ON "product_rate_lists"("organizationId");

-- CreateIndex
CREATE INDEX "product_rate_lists_companyId_idx" ON "product_rate_lists"("companyId");

-- CreateIndex
CREATE INDEX "product_rate_lists_finishedProductId_idx" ON "product_rate_lists"("finishedProductId");

-- CreateIndex
CREATE UNIQUE INDEX "product_rate_lists_companyId_finishedProductId_phase_key" ON "product_rate_lists"("companyId", "finishedProductId", "phase");

-- CreateIndex
CREATE INDEX "pricing_authority_limits_organizationId_idx" ON "pricing_authority_limits"("organizationId");

-- CreateIndex
CREATE INDEX "pricing_authority_limits_companyId_idx" ON "pricing_authority_limits"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_authority_limits_companyId_roleCode_key" ON "pricing_authority_limits"("companyId", "roleCode");

-- CreateIndex
CREATE INDEX "scheme_types_organizationId_idx" ON "scheme_types"("organizationId");

-- CreateIndex
CREATE INDEX "scheme_types_companyId_idx" ON "scheme_types"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "scheme_types_organizationId_code_key" ON "scheme_types"("organizationId", "code");

-- CreateIndex
CREATE INDEX "scheme_payment_types_organizationId_idx" ON "scheme_payment_types"("organizationId");

-- CreateIndex
CREATE INDEX "scheme_payment_types_companyId_idx" ON "scheme_payment_types"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "scheme_payment_types_organizationId_code_key" ON "scheme_payment_types"("organizationId", "code");

-- CreateIndex
CREATE INDEX "rate_lists_organizationId_idx" ON "rate_lists"("organizationId");

-- CreateIndex
CREATE INDEX "rate_lists_companyId_idx" ON "rate_lists"("companyId");

-- CreateIndex
CREATE INDEX "rate_lists_schemeId_idx" ON "rate_lists"("schemeId");

-- CreateIndex
CREATE INDEX "rate_lists_category_idx" ON "rate_lists"("category");

-- CreateIndex
CREATE INDEX "rate_lists_status_idx" ON "rate_lists"("status");

-- CreateIndex
CREATE UNIQUE INDEX "rate_lists_companyId_code_key" ON "rate_lists"("companyId", "code");

-- CreateIndex
CREATE INDEX "rate_list_versions_rateListId_idx" ON "rate_list_versions"("rateListId");

-- CreateIndex
CREATE INDEX "rate_list_versions_status_effectiveFrom_effectiveTo_idx" ON "rate_list_versions"("status", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "rate_list_versions_rateListId_versionNumber_key" ON "rate_list_versions"("rateListId", "versionNumber");

-- CreateIndex
CREATE INDEX "rate_list_items_rateListVersionId_idx" ON "rate_list_items"("rateListVersionId");

-- CreateIndex
CREATE INDEX "rate_list_items_finishedProductId_idx" ON "rate_list_items"("finishedProductId");

-- CreateIndex
CREATE INDEX "rate_list_items_packSizeId_idx" ON "rate_list_items"("packSizeId");

-- CreateIndex
CREATE INDEX "pricing_schemes_organizationId_idx" ON "pricing_schemes"("organizationId");

-- CreateIndex
CREATE INDEX "pricing_schemes_companyId_idx" ON "pricing_schemes"("companyId");

-- CreateIndex
CREATE INDEX "pricing_schemes_schemeTypeId_idx" ON "pricing_schemes"("schemeTypeId");

-- CreateIndex
CREATE INDEX "pricing_schemes_schemeType_idx" ON "pricing_schemes"("schemeType");

-- CreateIndex
CREATE INDEX "pricing_schemes_status_effectiveFrom_effectiveTo_idx" ON "pricing_schemes"("status", "effectiveFrom", "effectiveTo");

-- CreateIndex
CREATE UNIQUE INDEX "pricing_schemes_companyId_code_key" ON "pricing_schemes"("companyId", "code");

-- CreateIndex
CREATE INDEX "accounts_organizationId_accountType_idx" ON "accounts"("organizationId", "accountType");

-- CreateIndex
CREATE INDEX "accounts_companyId_idx" ON "accounts"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_organizationId_accountCode_key" ON "accounts"("organizationId", "accountCode");

-- CreateIndex
CREATE INDEX "journal_entries_organizationId_idx" ON "journal_entries"("organizationId");

-- CreateIndex
CREATE INDEX "journal_entries_companyId_entryDate_idx" ON "journal_entries"("companyId", "entryDate");

-- CreateIndex
CREATE INDEX "journal_entries_sourceType_sourceId_idx" ON "journal_entries"("sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_companyId_entryNumber_key" ON "journal_entries"("companyId", "entryNumber");

-- CreateIndex
CREATE INDEX "journal_entry_lines_journalEntryId_idx" ON "journal_entry_lines"("journalEntryId");

-- CreateIndex
CREATE INDEX "journal_entry_lines_accountId_idx" ON "journal_entry_lines"("accountId");

-- CreateIndex
CREATE INDEX "journal_entry_lines_dealerId_idx" ON "journal_entry_lines"("dealerId");

-- CreateIndex
CREATE INDEX "journal_entry_lines_vendorId_idx" ON "journal_entry_lines"("vendorId");

-- CreateIndex
CREATE INDEX "journal_entry_lines_regionId_idx" ON "journal_entry_lines"("regionId");

-- CreateIndex
CREATE INDEX "expense_entries_organizationId_idx" ON "expense_entries"("organizationId");

-- CreateIndex
CREATE INDEX "expense_entries_companyId_expenseDate_idx" ON "expense_entries"("companyId", "expenseDate");

-- CreateIndex
CREATE INDEX "expense_entries_category_idx" ON "expense_entries"("category");

-- CreateIndex
CREATE INDEX "expense_entries_employeeId_idx" ON "expense_entries"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "expense_entries_companyId_voucherNumber_key" ON "expense_entries"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "credit_limits_organizationId_idx" ON "credit_limits"("organizationId");

-- CreateIndex
CREATE INDEX "credit_limits_companyId_level_entityId_status_idx" ON "credit_limits"("companyId", "level", "entityId", "status");

-- CreateIndex
CREATE INDEX "credit_override_requests_organizationId_idx" ON "credit_override_requests"("organizationId");

-- CreateIndex
CREATE INDEX "credit_override_requests_companyId_status_idx" ON "credit_override_requests"("companyId", "status");

-- CreateIndex
CREATE INDEX "credit_override_requests_salesOrderId_idx" ON "credit_override_requests"("salesOrderId");

-- CreateIndex
CREATE INDEX "sales_targets_organizationId_idx" ON "sales_targets"("organizationId");

-- CreateIndex
CREATE INDEX "sales_targets_companyId_periodYear_periodMonth_idx" ON "sales_targets"("companyId", "periodYear", "periodMonth");

-- CreateIndex
CREATE UNIQUE INDEX "sales_targets_companyId_level_entityId_periodYear_periodMon_key" ON "sales_targets"("companyId", "level", "entityId", "periodYear", "periodMonth");

-- CreateIndex
CREATE INDEX "vehicles_organizationId_idx" ON "vehicles"("organizationId");

-- CreateIndex
CREATE INDEX "vehicles_companyId_idx" ON "vehicles"("companyId");

-- CreateIndex
CREATE INDEX "vehicles_currentEmployeeId_idx" ON "vehicles"("currentEmployeeId");

-- CreateIndex
CREATE INDEX "vehicles_status_idx" ON "vehicles"("status");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_companyId_vehicleNumber_key" ON "vehicles"("companyId", "vehicleNumber");

-- CreateIndex
CREATE INDEX "vehicle_assignments_organizationId_idx" ON "vehicle_assignments"("organizationId");

-- CreateIndex
CREATE INDEX "vehicle_assignments_companyId_idx" ON "vehicle_assignments"("companyId");

-- CreateIndex
CREATE INDEX "vehicle_assignments_vehicleId_idx" ON "vehicle_assignments"("vehicleId");

-- CreateIndex
CREATE INDEX "vehicle_assignments_employeeId_idx" ON "vehicle_assignments"("employeeId");

-- CreateIndex
CREATE INDEX "vehicle_assignments_status_idx" ON "vehicle_assignments"("status");

-- CreateIndex
CREATE INDEX "vehicle_expenses_organizationId_idx" ON "vehicle_expenses"("organizationId");

-- CreateIndex
CREATE INDEX "vehicle_expenses_companyId_idx" ON "vehicle_expenses"("companyId");

-- CreateIndex
CREATE INDEX "vehicle_expenses_vehicleId_idx" ON "vehicle_expenses"("vehicleId");

-- CreateIndex
CREATE INDEX "vehicle_expenses_employeeId_idx" ON "vehicle_expenses"("employeeId");

-- CreateIndex
CREATE INDEX "vehicle_expenses_companyId_expenseDate_idx" ON "vehicle_expenses"("companyId", "expenseDate");

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_expenses_companyId_voucherNumber_key" ON "vehicle_expenses"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "employee_salary_payments_organizationId_idx" ON "employee_salary_payments"("organizationId");

-- CreateIndex
CREATE INDEX "employee_salary_payments_companyId_idx" ON "employee_salary_payments"("companyId");

-- CreateIndex
CREATE INDEX "employee_salary_payments_employeeId_idx" ON "employee_salary_payments"("employeeId");

-- CreateIndex
CREATE INDEX "employee_salary_payments_companyId_salaryMonth_idx" ON "employee_salary_payments"("companyId", "salaryMonth");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_payments_companyId_voucherNumber_key" ON "employee_salary_payments"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "financial_transactions_organizationId_idx" ON "financial_transactions"("organizationId");

-- CreateIndex
CREATE INDEX "financial_transactions_companyId_transactionDate_idx" ON "financial_transactions"("companyId", "transactionDate");

-- CreateIndex
CREATE INDEX "financial_transactions_transactionType_idx" ON "financial_transactions"("transactionType");

-- CreateIndex
CREATE INDEX "financial_transactions_expenseHeadId_idx" ON "financial_transactions"("expenseHeadId");

-- CreateIndex
CREATE INDEX "financial_transactions_expenseSubCategoryId_idx" ON "financial_transactions"("expenseSubCategoryId");

-- CreateIndex
CREATE INDEX "financial_transactions_expenseItemId_idx" ON "financial_transactions"("expenseItemId");

-- CreateIndex
CREATE INDEX "financial_transactions_mainDivision_idx" ON "financial_transactions"("mainDivision");

-- CreateIndex
CREATE UNIQUE INDEX "financial_transactions_companyId_voucherNumber_key" ON "financial_transactions"("companyId", "voucherNumber");

-- CreateIndex
CREATE INDEX "provisional_receipts_organizationId_idx" ON "provisional_receipts"("organizationId");

-- CreateIndex
CREATE INDEX "provisional_receipts_companyId_receiptDate_idx" ON "provisional_receipts"("companyId", "receiptDate");

-- CreateIndex
CREATE INDEX "provisional_receipts_status_idx" ON "provisional_receipts"("status");

-- CreateIndex
CREATE INDEX "provisional_receipts_allocationStatus_idx" ON "provisional_receipts"("allocationStatus");

-- CreateIndex
CREATE UNIQUE INDEX "provisional_receipts_companyId_prNumber_key" ON "provisional_receipts"("companyId", "prNumber");

-- CreateIndex
CREATE INDEX "provisional_receipt_products_provisionalReceiptId_idx" ON "provisional_receipt_products"("provisionalReceiptId");

-- CreateIndex
CREATE INDEX "provisional_receipt_allocations_provisionalReceiptId_idx" ON "provisional_receipt_allocations"("provisionalReceiptId");

-- CreateIndex
CREATE INDEX "provisional_receipt_allocations_dealerId_idx" ON "provisional_receipt_allocations"("dealerId");

-- CreateIndex
CREATE INDEX "employee_cost_policies_organizationId_idx" ON "employee_cost_policies"("organizationId");

-- CreateIndex
CREATE INDEX "employee_cost_policies_companyId_roleScope_status_idx" ON "employee_cost_policies"("companyId", "roleScope", "status");

-- CreateIndex
CREATE INDEX "employee_cost_policies_companyId_employeeId_idx" ON "employee_cost_policies"("companyId", "employeeId");

-- CreateIndex
CREATE INDEX "expense_category_policies_organizationId_idx" ON "expense_category_policies"("organizationId");

-- CreateIndex
CREATE INDEX "expense_category_policies_companyId_isEmployeeCost_idx" ON "expense_category_policies"("companyId", "isEmployeeCost");

-- CreateIndex
CREATE UNIQUE INDEX "expense_category_policies_companyId_categoryKey_key" ON "expense_category_policies"("companyId", "categoryKey");

-- CreateIndex
CREATE INDEX "employee_expense_audits_organizationId_idx" ON "employee_expense_audits"("organizationId");

-- CreateIndex
CREATE INDEX "employee_expense_audits_companyId_employeeId_idx" ON "employee_expense_audits"("companyId", "employeeId");

-- CreateIndex
CREATE INDEX "employee_expense_audits_decision_idx" ON "employee_expense_audits"("decision");

-- CreateIndex
CREATE INDEX "bank_accounts_organizationId_idx" ON "bank_accounts"("organizationId");

-- CreateIndex
CREATE INDEX "bank_accounts_companyId_bankName_idx" ON "bank_accounts"("companyId", "bankName");

-- CreateIndex
CREATE UNIQUE INDEX "bank_accounts_companyId_accountNumber_key" ON "bank_accounts"("companyId", "accountNumber");

-- CreateIndex
CREATE INDEX "expense_heads_organizationId_idx" ON "expense_heads"("organizationId");

-- CreateIndex
CREATE INDEX "expense_heads_companyId_mainDivision_idx" ON "expense_heads"("companyId", "mainDivision");

-- CreateIndex
CREATE INDEX "expense_heads_companyId_isActive_idx" ON "expense_heads"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "expense_heads_companyId_code_key" ON "expense_heads"("companyId", "code");

-- CreateIndex
CREATE INDEX "expense_sub_categories_organizationId_idx" ON "expense_sub_categories"("organizationId");

-- CreateIndex
CREATE INDEX "expense_sub_categories_expenseHeadId_idx" ON "expense_sub_categories"("expenseHeadId");

-- CreateIndex
CREATE INDEX "expense_sub_categories_companyId_isActive_idx" ON "expense_sub_categories"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "expense_sub_categories_companyId_code_key" ON "expense_sub_categories"("companyId", "code");

-- CreateIndex
CREATE INDEX "expense_items_organizationId_idx" ON "expense_items"("organizationId");

-- CreateIndex
CREATE INDEX "expense_items_expenseHeadId_idx" ON "expense_items"("expenseHeadId");

-- CreateIndex
CREATE INDEX "expense_items_subCategoryId_idx" ON "expense_items"("subCategoryId");

-- CreateIndex
CREATE INDEX "expense_items_companyId_isActive_idx" ON "expense_items"("companyId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "expense_items_companyId_code_key" ON "expense_items"("companyId", "code");

-- AddForeignKey
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "platform_tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_parentCompanyId_fkey" FOREIGN KEY ("parentCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plants" ADD CONSTRAINT "plants_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "departments" ADD CONSTRAINT "departments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_plantId_fkey" FOREIGN KEY ("plantId") REFERENCES "plants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouses" ADD CONSTRAINT "warehouses_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "regions" ADD CONSTRAINT "regions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "regions" ADD CONSTRAINT "regions_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zones" ADD CONSTRAINT "zones_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "zones" ADD CONSTRAINT "zones_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "territories" ADD CONSTRAINT "territories_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "territories" ADD CONSTRAINT "territories_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_plantId_fkey" FOREIGN KEY ("plantId") REFERENCES "plants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_managerId_fkey" FOREIGN KEY ("managerId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "roles" ADD CONSTRAINT "roles_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_plantId_fkey" FOREIGN KEY ("plantId") REFERENCES "plants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feature_flag_overrides" ADD CONSTRAINT "feature_flag_overrides_flagId_fkey" FOREIGN KEY ("flagId") REFERENCES "feature_flags"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_rules" ADD CONSTRAINT "approval_rules_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_history" ADD CONSTRAINT "approval_history_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "approval_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_notifications" ADD CONSTRAINT "user_notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_documents" ADD CONSTRAINT "vendor_documents_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requisitions" ADD CONSTRAINT "purchase_requisitions_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_requisition_items" ADD CONSTRAINT "purchase_requisition_items_prId_fkey" FOREIGN KEY ("prId") REFERENCES "purchase_requisitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_for_quotations" ADD CONSTRAINT "request_for_quotations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_for_quotations" ADD CONSTRAINT "request_for_quotations_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "request_for_quotations" ADD CONSTRAINT "request_for_quotations_prId_fkey" FOREIGN KEY ("prId") REFERENCES "purchase_requisitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_vendors" ADD CONSTRAINT "rfq_vendors_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "request_for_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rfq_vendors" ADD CONSTRAINT "rfq_vendors_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "request_for_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotations" ADD CONSTRAINT "vendor_quotations_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotation_items" ADD CONSTRAINT "vendor_quotation_items_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "vendor_quotations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_prId_fkey" FOREIGN KEY ("prId") REFERENCES "purchase_requisitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_rfqId_fkey" FOREIGN KEY ("rfqId") REFERENCES "request_for_quotations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_notes" ADD CONSTRAINT "goods_receipt_notes_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_note_items" ADD CONSTRAINT "goods_receipt_note_items_grnId_fkey" FOREIGN KEY ("grnId") REFERENCES "goods_receipt_notes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_note_items" ADD CONSTRAINT "goods_receipt_note_items_poItemId_fkey" FOREIGN KEY ("poItemId") REFERENCES "purchase_order_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_performances" ADD CONSTRAINT "vendor_performances_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_performances" ADD CONSTRAINT "vendor_performances_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uom_conversions" ADD CONSTRAINT "uom_conversions_fromUomId_fkey" FOREIGN KEY ("fromUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "uom_conversions" ADD CONSTRAINT "uom_conversions_toUomId_fkey" FOREIGN KEY ("toUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "material_categories" ADD CONSTRAINT "material_categories_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_materials" ADD CONSTRAINT "raw_materials_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_materials" ADD CONSTRAINT "raw_materials_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_materials" ADD CONSTRAINT "raw_materials_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "material_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_materials" ADD CONSTRAINT "raw_materials_baseUomId_fkey" FOREIGN KEY ("baseUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_materials" ADD CONSTRAINT "raw_materials_purchaseUomId_fkey" FOREIGN KEY ("purchaseUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_materials" ADD CONSTRAINT "packing_materials_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_materials" ADD CONSTRAINT "packing_materials_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_materials" ADD CONSTRAINT "packing_materials_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "material_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_materials" ADD CONSTRAINT "packing_materials_baseUomId_fkey" FOREIGN KEY ("baseUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "packing_materials" ADD CONSTRAINT "packing_materials_purchaseUomId_fkey" FOREIGN KEY ("purchaseUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pack_sizes" ADD CONSTRAINT "pack_sizes_uomId_fkey" FOREIGN KEY ("uomId") REFERENCES "units_of_measure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_packSizeId_fkey" FOREIGN KEY ("packSizeId") REFERENCES "pack_sizes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_packagingMaterialId_fkey" FOREIGN KEY ("packagingMaterialId") REFERENCES "packing_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_baseUomId_fkey" FOREIGN KEY ("baseUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finished_products" ADD CONSTRAINT "finished_products_salesUomId_fkey" FOREIGN KEY ("salesUomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_batches" ADD CONSTRAINT "product_batches_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_costings" ADD CONSTRAINT "product_costings_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_costing_material_lines" ADD CONSTRAINT "product_costing_material_lines_costingId_fkey" FOREIGN KEY ("costingId") REFERENCES "product_costings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_costing_material_lines" ADD CONSTRAINT "product_costing_material_lines_rawMaterialId_fkey" FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_costing_packaging_lines" ADD CONSTRAINT "product_costing_packaging_lines_costingId_fkey" FOREIGN KEY ("costingId") REFERENCES "product_costings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_costing_packaging_lines" ADD CONSTRAINT "product_costing_packaging_lines_packingMaterialId_fkey" FOREIGN KEY ("packingMaterialId") REFERENCES "packing_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_locations" ADD CONSTRAINT "warehouse_locations_parentLocationId_fkey" FOREIGN KEY ("parentLocationId") REFERENCES "warehouse_locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_lines" ADD CONSTRAINT "production_lines_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_lines" ADD CONSTRAINT "production_lines_plantId_fkey" FOREIGN KEY ("plantId") REFERENCES "plants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "production_lines" ADD CONSTRAINT "production_lines_capacityUomId_fkey" FOREIGN KEY ("capacityUomId") REFERENCES "units_of_measure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_plantId_fkey" FOREIGN KEY ("plantId") REFERENCES "plants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qc_specifications" ADD CONSTRAINT "qc_specifications_rawMaterialId_fkey" FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qc_specifications" ADD CONSTRAINT "qc_specifications_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qc_parameters" ADD CONSTRAINT "qc_parameters_specificationId_fkey" FOREIGN KEY ("specificationId") REFERENCES "qc_specifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "formula_boms" ADD CONSTRAINT "formula_boms_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "formula_boms" ADD CONSTRAINT "formula_boms_batchSizeUomId_fkey" FOREIGN KEY ("batchSizeUomId") REFERENCES "units_of_measure"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "formula_bom_components" ADD CONSTRAINT "formula_bom_components_formulaId_fkey" FOREIGN KEY ("formulaId") REFERENCES "formula_boms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "formula_bom_components" ADD CONSTRAINT "formula_bom_components_rawMaterialId_fkey" FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "formula_bom_components" ADD CONSTRAINT "formula_bom_components_packingMaterialId_fkey" FOREIGN KEY ("packingMaterialId") REFERENCES "packing_materials"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "formula_bom_components" ADD CONSTRAINT "formula_bom_components_uomId_fkey" FOREIGN KEY ("uomId") REFERENCES "units_of_measure"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_terms" ADD CONSTRAINT "payment_terms_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_categories" ADD CONSTRAINT "tax_categories_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercompany_pricing_rules" ADD CONSTRAINT "intercompany_pricing_rules_sourceCompanyId_fkey" FOREIGN KEY ("sourceCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercompany_pricing_rules" ADD CONSTRAINT "intercompany_pricing_rules_targetCompanyId_fkey" FOREIGN KEY ("targetCompanyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intercompany_pricing_rules" ADD CONSTRAINT "intercompany_pricing_rules_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_territoryId_fkey" FOREIGN KEY ("territoryId") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealers" ADD CONSTRAINT "dealers_assignedFieldOfficerId_fkey" FOREIGN KEY ("assignedFieldOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_officer_dealer_assignments" ADD CONSTRAINT "sales_officer_dealer_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_officer_dealer_assignments" ADD CONSTRAINT "sales_officer_dealer_assignments_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_assignment_history" ADD CONSTRAINT "dealer_assignment_history_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_assignment_history" ADD CONSTRAINT "dealer_assignment_history_salesOfficerId_fkey" FOREIGN KEY ("salesOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_assignment_history" ADD CONSTRAINT "dealer_assignment_history_territoryId_fkey" FOREIGN KEY ("territoryId") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_market_assignments" ADD CONSTRAINT "user_market_assignments_territoryId_fkey" FOREIGN KEY ("territoryId") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "purchase_invoice_items_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "purchase_invoice_items_rawMaterialId_fkey" FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "purchase_invoice_items_packingMaterialId_fkey" FOREIGN KEY ("packingMaterialId") REFERENCES "packing_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoice_items" ADD CONSTRAINT "purchase_invoice_items_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_document_attachments" ADD CONSTRAINT "purchase_document_attachments_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_rawMaterialId_fkey" FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_packingMaterialId_fkey" FOREIGN KEY ("packingMaterialId") REFERENCES "packing_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_salesOfficerId_fkey" FOREIGN KEY ("salesOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_rateListId_fkey" FOREIGN KEY ("rateListId") REFERENCES "rate_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_rateListVersionId_fkey" FOREIGN KEY ("rateListVersionId") REFERENCES "rate_list_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "pricing_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_territoryId_fkey" FOREIGN KEY ("territoryId") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_areaManagerId_fkey" FOREIGN KEY ("areaManagerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_orders" ADD CONSTRAINT "sales_orders_businessManagerId_fkey" FOREIGN KEY ("businessManagerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "product_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_rateListId_fkey" FOREIGN KEY ("rateListId") REFERENCES "rate_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_rateListVersionId_fkey" FOREIGN KEY ("rateListVersionId") REFERENCES "rate_list_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_order_items" ADD CONSTRAINT "sales_order_items_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "pricing_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_salesOfficerId_fkey" FOREIGN KEY ("salesOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_territoryId_fkey" FOREIGN KEY ("territoryId") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_zoneId_fkey" FOREIGN KEY ("zoneId") REFERENCES "zones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_areaManagerId_fkey" FOREIGN KEY ("areaManagerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_businessManagerId_fkey" FOREIGN KEY ("businessManagerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "sales_invoice_items_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "sales_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "sales_invoice_items_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_invoice_items" ADD CONSTRAINT "sales_invoice_items_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "product_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "sales_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_returns" ADD CONSTRAINT "sales_returns_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "sales_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_return_items" ADD CONSTRAINT "sales_return_items_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_payment_receipts" ADD CONSTRAINT "dealer_payment_receipts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_payment_receipts" ADD CONSTRAINT "dealer_payment_receipts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_payment_receipts" ADD CONSTRAINT "dealer_payment_receipts_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_payment_receipts" ADD CONSTRAINT "dealer_payment_receipts_salesOfficerId_fkey" FOREIGN KEY ("salesOfficerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_rawMaterialId_fkey" FOREIGN KEY ("rawMaterialId") REFERENCES "raw_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_packingMaterialId_fkey" FOREIGN KEY ("packingMaterialId") REFERENCES "packing_materials"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warehouse_stocks" ADD CONSTRAINT "warehouse_stocks_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "purchase_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "sales_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_ledger_entries" ADD CONSTRAINT "stock_ledger_entries_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "sales_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_ledger_entries" ADD CONSTRAINT "dealer_ledger_entries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_ledger_entries" ADD CONSTRAINT "dealer_ledger_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_ledger_entries" ADD CONSTRAINT "dealer_ledger_entries_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_ledger_entries" ADD CONSTRAINT "dealer_ledger_entries_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "sales_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_ledger_entries" ADD CONSTRAINT "dealer_ledger_entries_dealerPaymentId_fkey" FOREIGN KEY ("dealerPaymentId") REFERENCES "dealer_payment_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "dealer_ledger_entries" ADD CONSTRAINT "dealer_ledger_entries_salesReturnId_fkey" FOREIGN KEY ("salesReturnId") REFERENCES "sales_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ledger_entries" ADD CONSTRAINT "vendor_ledger_entries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ledger_entries" ADD CONSTRAINT "vendor_ledger_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ledger_entries" ADD CONSTRAINT "vendor_ledger_entries_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ledger_entries" ADD CONSTRAINT "vendor_ledger_entries_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ledger_entries" ADD CONSTRAINT "vendor_ledger_entries_vendorPaymentId_fkey" FOREIGN KEY ("vendorPaymentId") REFERENCES "vendor_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ledger_entries" ADD CONSTRAINT "vendor_ledger_entries_purchaseReturnId_fkey" FOREIGN KEY ("purchaseReturnId") REFERENCES "purchase_returns"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_passes" ADD CONSTRAINT "gate_passes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_passes" ADD CONSTRAINT "gate_passes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_passes" ADD CONSTRAINT "gate_passes_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_passes" ADD CONSTRAINT "gate_passes_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_passes" ADD CONSTRAINT "gate_passes_purchaseInvoiceId_fkey" FOREIGN KEY ("purchaseInvoiceId") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_passes" ADD CONSTRAINT "gate_passes_salesInvoiceId_fkey" FOREIGN KEY ("salesInvoiceId") REFERENCES "sales_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gate_pass_items" ADD CONSTRAINT "gate_pass_items_gatePassId_fkey" FOREIGN KEY ("gatePassId") REFERENCES "gate_passes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_rate_lists" ADD CONSTRAINT "product_rate_lists_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_rate_lists" ADD CONSTRAINT "product_rate_lists_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_rate_lists" ADD CONSTRAINT "product_rate_lists_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_authority_limits" ADD CONSTRAINT "pricing_authority_limits_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_authority_limits" ADD CONSTRAINT "pricing_authority_limits_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheme_types" ADD CONSTRAINT "scheme_types_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheme_types" ADD CONSTRAINT "scheme_types_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheme_payment_types" ADD CONSTRAINT "scheme_payment_types_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheme_payment_types" ADD CONSTRAINT "scheme_payment_types_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_lists" ADD CONSTRAINT "rate_lists_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_lists" ADD CONSTRAINT "rate_lists_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_lists" ADD CONSTRAINT "rate_lists_schemeId_fkey" FOREIGN KEY ("schemeId") REFERENCES "pricing_schemes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_list_versions" ADD CONSTRAINT "rate_list_versions_rateListId_fkey" FOREIGN KEY ("rateListId") REFERENCES "rate_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_list_items" ADD CONSTRAINT "rate_list_items_rateListVersionId_fkey" FOREIGN KEY ("rateListVersionId") REFERENCES "rate_list_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_list_items" ADD CONSTRAINT "rate_list_items_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_list_items" ADD CONSTRAINT "rate_list_items_packSizeId_fkey" FOREIGN KEY ("packSizeId") REFERENCES "pack_sizes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_schemes" ADD CONSTRAINT "pricing_schemes_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_schemes" ADD CONSTRAINT "pricing_schemes_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_schemes" ADD CONSTRAINT "pricing_schemes_schemeTypeId_fkey" FOREIGN KEY ("schemeTypeId") REFERENCES "scheme_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pricing_schemes" ADD CONSTRAINT "pricing_schemes_baseRateListId_fkey" FOREIGN KEY ("baseRateListId") REFERENCES "rate_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entry_lines" ADD CONSTRAINT "journal_entry_lines_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_expenseAccountId_fkey" FOREIGN KEY ("expenseAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_paymentAccountId_fkey" FOREIGN KEY ("paymentAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_entries" ADD CONSTRAINT "expense_entries_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_limits" ADD CONSTRAINT "credit_limits_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_limits" ADD CONSTRAINT "credit_limits_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_override_requests" ADD CONSTRAINT "credit_override_requests_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_override_requests" ADD CONSTRAINT "credit_override_requests_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_override_requests" ADD CONSTRAINT "credit_override_requests_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_targets" ADD CONSTRAINT "sales_targets_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_currentEmployeeId_fkey" FOREIGN KEY ("currentEmployeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_assignments" ADD CONSTRAINT "vehicle_assignments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_expenses" ADD CONSTRAINT "vehicle_expenses_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_expenses" ADD CONSTRAINT "vehicle_expenses_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_expenses" ADD CONSTRAINT "vehicle_expenses_vehicleId_fkey" FOREIGN KEY ("vehicleId") REFERENCES "vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_expenses" ADD CONSTRAINT "vehicle_expenses_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_payments" ADD CONSTRAINT "employee_salary_payments_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_payments" ADD CONSTRAINT "employee_salary_payments_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_payments" ADD CONSTRAINT "employee_salary_payments_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_contraAccountId_fkey" FOREIGN KEY ("contraAccountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_expenseHeadId_fkey" FOREIGN KEY ("expenseHeadId") REFERENCES "expense_heads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_expenseSubCategoryId_fkey" FOREIGN KEY ("expenseSubCategoryId") REFERENCES "expense_sub_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_transactions" ADD CONSTRAINT "financial_transactions_expenseItemId_fkey" FOREIGN KEY ("expenseItemId") REFERENCES "expense_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipts" ADD CONSTRAINT "provisional_receipts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipts" ADD CONSTRAINT "provisional_receipts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipts" ADD CONSTRAINT "provisional_receipts_partyDealerId_fkey" FOREIGN KEY ("partyDealerId") REFERENCES "dealers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipts" ADD CONSTRAINT "provisional_receipts_regionId_fkey" FOREIGN KEY ("regionId") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipts" ADD CONSTRAINT "provisional_receipts_territoryId_fkey" FOREIGN KEY ("territoryId") REFERENCES "territories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipts" ADD CONSTRAINT "provisional_receipts_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipt_products" ADD CONSTRAINT "provisional_receipt_products_provisionalReceiptId_fkey" FOREIGN KEY ("provisionalReceiptId") REFERENCES "provisional_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipt_products" ADD CONSTRAINT "provisional_receipt_products_finishedProductId_fkey" FOREIGN KEY ("finishedProductId") REFERENCES "finished_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipt_allocations" ADD CONSTRAINT "provisional_receipt_allocations_provisionalReceiptId_fkey" FOREIGN KEY ("provisionalReceiptId") REFERENCES "provisional_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "provisional_receipt_allocations" ADD CONSTRAINT "provisional_receipt_allocations_dealerId_fkey" FOREIGN KEY ("dealerId") REFERENCES "dealers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_cost_policies" ADD CONSTRAINT "employee_cost_policies_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_cost_policies" ADD CONSTRAINT "employee_cost_policies_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_cost_policies" ADD CONSTRAINT "employee_cost_policies_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_category_policies" ADD CONSTRAINT "expense_category_policies_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_category_policies" ADD CONSTRAINT "expense_category_policies_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_expense_audits" ADD CONSTRAINT "employee_expense_audits_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_expense_audits" ADD CONSTRAINT "employee_expense_audits_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_expense_audits" ADD CONSTRAINT "employee_expense_audits_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_heads" ADD CONSTRAINT "expense_heads_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_heads" ADD CONSTRAINT "expense_heads_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_sub_categories" ADD CONSTRAINT "expense_sub_categories_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_sub_categories" ADD CONSTRAINT "expense_sub_categories_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_sub_categories" ADD CONSTRAINT "expense_sub_categories_expenseHeadId_fkey" FOREIGN KEY ("expenseHeadId") REFERENCES "expense_heads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_expenseHeadId_fkey" FOREIGN KEY ("expenseHeadId") REFERENCES "expense_heads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_items" ADD CONSTRAINT "expense_items_subCategoryId_fkey" FOREIGN KEY ("subCategoryId") REFERENCES "expense_sub_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

