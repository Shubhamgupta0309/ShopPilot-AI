import { z } from 'zod';
import { TENANT_ROLES } from './roles.js';

export const registerUserSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  workspaceName: z.string().min(2).max(80).optional(),
  workspaceSlug: z
    .string()
    .min(2)
    .max(50)
    .regex(/^[a-z0-9-]+$/, 'Slug must contain lowercase letters, numbers, and hyphens')
    .optional(),
  industry: z.string().min(2).max(80).optional(),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const customerRegisterSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  phone: z.string().min(6).max(24).optional(),
});

export const createAddressSchema = z.object({
  label: z.string().min(1).max(40).default('Home'),
  recipientName: z.string().min(2).max(120),
  line1: z.string().min(3).max(200),
  line2: z.string().max(200).optional(),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(80),
  postalCode: z.string().min(3).max(20),
  country: z.string().min(2).max(60).default('India'),
  phone: z.string().min(6).max(24),
  isDefault: z.boolean().optional(),
});

export const addToCartSchema = z.object({
  variantId: z.string().uuid(),
  quantity: z.number().int().min(1).max(50),
});

export const updateCartItemSchema = z.object({
  quantity: z.number().int().min(1).max(50),
});

export const checkoutSchema = z.object({
  addressId: z.string().uuid().optional(),
  shippingAddress: createAddressSchema.omit({ label: true, isDefault: true }).optional(),
  simulatePaymentOutcome: z.enum(['SUCCEED', 'FAIL']).default('SUCCEED'),
  failureReason: z.string().max(200).optional(),
  notes: z.string().max(500).optional(),
});

export const cancelOrderRequestSchema = z.object({
  reason: z.string().min(5).max(500),
});

export const createProductSchema = z.object({
  categoryId: z.string().uuid().optional(),
  name: z.string().min(2).max(160),
  slug: z
    .string()
    .min(2)
    .max(160)
    .regex(/^[a-z0-9-]+$/),
  description: z.string().min(5).max(4000),
  imageUrl: z.string().url().optional(),
  basePriceCents: z.number().int().positive(),
  status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).default('ACTIVE'),
  variants: z
    .array(
      z.object({
        sku: z.string().min(2).max(64),
        size: z.string().max(40).optional(),
        color: z.string().max(40).optional(),
        priceCents: z.number().int().positive(),
        stockQuantity: z.number().int().min(0),
        lowStockThreshold: z.number().int().min(0).default(5),
      })
    )
    .min(1),
});

export const inventoryAdjustmentSchema = z.object({
  variantId: z.string().uuid(),
  quantityDelta: z.number().int().refine((n) => n !== 0, 'Delta cannot be zero'),
  type: z.enum(['RESTOCK', 'ADJUSTMENT', 'RETURN']).default('ADJUSTMENT'),
  reason: z.string().min(3).max(300),
});

export const inviteMemberSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2).max(120).optional(),
  role: z.enum(TENANT_ROLES).refine((r) => r !== 'OWNER', 'Cannot invite another OWNER directly'),
});

export const aiChatRequestSchema = z.object({
  prompt: z.string().min(2).max(2000),
  conversationId: z.string().uuid().optional(),
});
