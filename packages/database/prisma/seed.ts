import { PrismaClient } from '@prisma/client';
import { hashPassword } from '@shoppilot/utilities';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding ShopPilot AI database...');

  const demoPasswordHash = await hashPassword('ShopPilot@123');

  // 1. Platform Super-Admin
  const superAdmin = await prisma.user.upsert({
    where: { email: 'superadmin@shoppilot.ai' },
    update: {},
    create: {
      email: 'superadmin@shoppilot.ai',
      passwordHash: demoPasswordHash,
      fullName: 'Aarav Mehta (Platform Super-Admin)',
      isSuperAdmin: true,
    },
  });

  // 2. Tenant Users
  const stylekartOwner = await prisma.user.upsert({
    where: { email: 'owner@stylekart.in' },
    update: {},
    create: {
      email: 'owner@stylekart.in',
      passwordHash: demoPasswordHash,
      fullName: 'Riya Sharma',
    },
  });

  const stylekartStaff = await prisma.user.upsert({
    where: { email: 'staff@stylekart.in' },
    update: {},
    create: {
      email: 'staff@stylekart.in',
      passwordHash: demoPasswordHash,
      fullName: 'Kabir Nair',
    },
  });

  const stylekartViewer = await prisma.user.upsert({
    where: { email: 'viewer@stylekart.in' },
    update: {},
    create: {
      email: 'viewer@stylekart.in',
      passwordHash: demoPasswordHash,
      fullName: 'Neha Joshi',
    },
  });

  const urbannestOwner = await prisma.user.upsert({
    where: { email: 'owner@urbannest.in' },
    update: {},
    create: {
      email: 'owner@urbannest.in',
      passwordHash: demoPasswordHash,
      fullName: 'Vikram Desai',
    },
  });

  const glowcareOwner = await prisma.user.upsert({
    where: { email: 'owner@glowcare.in' },
    update: {},
    create: {
      email: 'owner@glowcare.in',
      passwordHash: demoPasswordHash,
      fullName: 'Ananya Verma',
    },
  });

  // 3. Tenants
  const stylekart = await prisma.tenant.upsert({
    where: { slug: 'stylekart' },
    update: {},
    create: {
      name: 'StyleKart',
      slug: 'stylekart',
      industry: 'Clothing & Apparel',
      currency: 'INR',
      aiConfig: { allowRecommendations: true, autoCreateAlerts: true },
    },
  });

  const urbannest = await prisma.tenant.upsert({
    where: { slug: 'urbannest' },
    update: {},
    create: {
      name: 'UrbanNest',
      slug: 'urbannest',
      industry: 'Home Decor',
      currency: 'INR',
      aiConfig: { allowRecommendations: true, autoCreateAlerts: true },
    },
  });

  const glowcare = await prisma.tenant.upsert({
    where: { slug: 'glowcare' },
    update: {},
    create: {
      name: 'GlowCare',
      slug: 'glowcare',
      industry: 'Skincare & Beauty',
      currency: 'INR',
      aiConfig: { allowRecommendations: true, autoCreateAlerts: true },
    },
  });

  // 4. Tenant Memberships
  const memberships = [
    { tenantId: stylekart.id, userId: stylekartOwner.id, role: 'OWNER' as const },
    { tenantId: stylekart.id, userId: stylekartStaff.id, role: 'STAFF' as const },
    { tenantId: stylekart.id, userId: stylekartViewer.id, role: 'VIEWER' as const },
    { tenantId: urbannest.id, userId: urbannestOwner.id, role: 'OWNER' as const },
    { tenantId: glowcare.id, userId: glowcareOwner.id, role: 'OWNER' as const },
  ];

  for (const m of memberships) {
    await prisma.tenantMembership.upsert({
      where: { tenantId_userId: { tenantId: m.tenantId, userId: m.userId } },
      update: { role: m.role },
      create: m,
    });
  }

  // 5. Default Mock Integrations per Tenant
  for (const tenant of [stylekart, urbannest, glowcare]) {
    const defaults = [
      { type: 'PAYMENT' as const, provider: 'MOCK_PAY', settings: { mode: 'sandbox' } },
      { type: 'SHIPPING' as const, provider: 'MOCK_SHIP', settings: { defaultCarrier: 'BlueDart-Sim' } },
      { type: 'NOTIFICATION' as const, provider: 'MOCK_NOTIF', settings: { channels: ['EMAIL', 'WHATSAPP'] } },
    ];
    for (const cfg of defaults) {
      await prisma.integrationConfig.upsert({
        where: {
          tenantId_type_provider: {
            tenantId: tenant.id,
            type: cfg.type,
            provider: cfg.provider,
          },
        },
        update: {},
        create: {
          tenantId: tenant.id,
          type: cfg.type,
          provider: cfg.provider,
          isEnabled: true,
          isSimulated: true,
          settings: cfg.settings,
          healthStatus: 'HEALTHY',
          lastCheckedAt: new Date(),
        },
      });
    }
  }

  // 6. StyleKart Categories & Products
  const catOuterwear = await prisma.category.upsert({
    where: { tenantId_slug: { tenantId: stylekart.id, slug: 'outerwear' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      name: 'Outerwear',
      slug: 'outerwear',
      description: 'Structured jackets, overshirts, and seasonal layers',
    },
  });

  const catTees = await prisma.category.upsert({
    where: { tenantId_slug: { tenantId: stylekart.id, slug: 'essentials' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      name: 'Essentials',
      slug: 'essentials',
      description: 'Heavyweight organic cotton tees and everyday staples',
    },
  });

  const catDenim = await prisma.category.upsert({
    where: { tenantId_slug: { tenantId: stylekart.id, slug: 'denim' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      name: 'Denim',
      slug: 'denim',
      description: 'Selvedge and relaxed-fit everyday denim',
    },
  });

  const jacket = await prisma.product.upsert({
    where: { tenantId_slug: { tenantId: stylekart.id, slug: 'atelier-linen-overshirt' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      categoryId: catOuterwear.id,
      name: 'Atelier Linen Overshirt',
      slug: 'atelier-linen-overshirt',
      description: 'Breathable Belgian linen-cotton overshirt tailored for layered city wear.',
      imageUrl: 'https://images.unsplash.com/photo-1591047139829-d91aecb6caea?w=800',
      basePriceCents: 349900,
      status: 'ACTIVE',
    },
  });

  const tee = await prisma.product.upsert({
    where: { tenantId_slug: { tenantId: stylekart.id, slug: 'heavyweight-supima-tee' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      categoryId: catTees.id,
      name: 'Heavyweight Supima Tee',
      slug: 'heavyweight-supima-tee',
      description: '260 GSM combed Supima cotton crew neck with relaxed drop-shoulder drape.',
      imageUrl: 'https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=800',
      basePriceCents: 129900,
      status: 'ACTIVE',
    },
  });

  const denim = await prisma.product.upsert({
    where: { tenantId_slug: { tenantId: stylekart.id, slug: 'selvedge-tapered-jeans' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      categoryId: catDenim.id,
      name: 'Selvedge Tapered Jeans',
      slug: 'selvedge-tapered-jeans',
      description: '13oz Japanese selvedge indigo denim with clean tapered silhouette.',
      imageUrl: 'https://images.unsplash.com/photo-1542272604-787c3835535d?w=800',
      basePriceCents: 429900,
      status: 'ACTIVE',
    },
  });

  const skVariants = [
    {
      productId: jacket.id,
      sku: 'SK-OVS-OLV-M',
      size: 'M',
      color: 'Olive',
      priceCents: 349900,
      stockQuantity: 18,
      lowStockThreshold: 5,
    },
    {
      productId: jacket.id,
      sku: 'SK-OVS-OLV-L',
      size: 'L',
      color: 'Olive',
      priceCents: 349900,
      stockQuantity: 3, // Low stock!
      lowStockThreshold: 5,
    },
    {
      productId: tee.id,
      sku: 'SK-TEE-BLK-M',
      size: 'M',
      color: 'Obsidian Black',
      priceCents: 129900,
      stockQuantity: 42,
      lowStockThreshold: 10,
    },
    {
      productId: tee.id,
      sku: 'SK-TEE-SND-L',
      size: 'L',
      color: 'Warm Sand',
      priceCents: 129900,
      stockQuantity: 4, // Low stock!
      lowStockThreshold: 8,
    },
    {
      productId: denim.id,
      sku: 'SK-DNM-IND-32',
      size: '32',
      color: 'Raw Indigo',
      priceCents: 429900,
      stockQuantity: 14,
      lowStockThreshold: 5,
    },
  ];

  const createdVariants: Record<string, { id: string; productId: string; priceCents: number }> = {};
  for (const v of skVariants) {
    const variant = await prisma.productVariant.upsert({
      where: { tenantId_sku: { tenantId: stylekart.id, sku: v.sku } },
      update: {},
      create: {
        tenantId: stylekart.id,
        ...v,
      },
    });
    createdVariants[v.sku] = { id: variant.id, productId: v.productId, priceCents: v.priceCents };
  }

  // UrbanNest & GlowCare Sample Products (for isolation testing)
  const unProduct = await prisma.product.upsert({
    where: { tenantId_slug: { tenantId: urbannest.id, slug: 'terracotta-table-lamp' } },
    update: {},
    create: {
      tenantId: urbannest.id,
      name: 'Terracotta Table Lamp',
      slug: 'terracotta-table-lamp',
      description: 'Hand-thrown matte terracotta bedside lamp with linen shade.',
      basePriceCents: 289900,
      status: 'ACTIVE',
    },
  });

  await prisma.productVariant.upsert({
    where: { tenantId_sku: { tenantId: urbannest.id, sku: 'UN-LMP-TER-01' } },
    update: {},
    create: {
      tenantId: urbannest.id,
      productId: unProduct.id,
      sku: 'UN-LMP-TER-01',
      color: 'Terracotta',
      priceCents: 289900,
      stockQuantity: 12,
      lowStockThreshold: 4,
    },
  });

  const gcProduct = await prisma.product.upsert({
    where: { tenantId_slug: { tenantId: glowcare.id, slug: 'niacinamide-barrier-serum' } },
    update: {},
    create: {
      tenantId: glowcare.id,
      name: 'Niacinamide 10% Barrier Serum',
      slug: 'niacinamide-barrier-serum',
      description: 'Fragrance-free hydrating daily serum with zinc PCA.',
      basePriceCents: 89900,
      status: 'ACTIVE',
    },
  });

  await prisma.productVariant.upsert({
    where: { tenantId_sku: { tenantId: glowcare.id, sku: 'GC-SRM-NIA-30' } },
    update: {},
    create: {
      tenantId: glowcare.id,
      productId: gcProduct.id,
      sku: 'GC-SRM-NIA-30',
      size: '30ml',
      priceCents: 89900,
      stockQuantity: 25,
      lowStockThreshold: 6,
    },
  });

  // 7. StyleKart Demo Customer & Orders (including ORD-1024 Delayed + ORD-1025 Payment Failed)
  const shopper = await prisma.customer.upsert({
    where: { tenantId_email: { tenantId: stylekart.id, email: 'rahul.kapoor@example.com' } },
    update: {},
    create: {
      tenantId: stylekart.id,
      email: 'rahul.kapoor@example.com',
      passwordHash: demoPasswordHash,
      fullName: 'Rahul Kapoor',
      phone: '+91-9876543210',
    },
  });

  const existingOrd1024 = await prisma.order.findUnique({
    where: { tenantId_orderNumber: { tenantId: stylekart.id, orderNumber: 'ORD-1024' } },
  });

  if (!existingOrd1024 && createdVariants['SK-OVS-OLV-M']) {
    const v1 = createdVariants['SK-OVS-OLV-M'];
    const ord1024 = await prisma.order.create({
      data: {
        tenantId: stylekart.id,
        orderNumber: 'ORD-1024',
        customerId: shopper.id,
        status: 'SHIPPED',
        paymentStatus: 'PAID',
        subtotalCents: v1.priceCents,
        shippingCents: 0,
        taxCents: 0,
        totalCents: v1.priceCents,
        currency: 'INR',
        idempotencyKey: 'seed-ord-1024',
        shippingAddress: {
          recipientName: 'Rahul Kapoor',
          line1: '42 Linking Road, Bandra West',
          city: 'Mumbai',
          state: 'Maharashtra',
          postalCode: '400050',
          country: 'India',
          phone: '+91-9876543210',
        },
        items: {
          create: {
            tenantId: stylekart.id,
            productId: v1.productId,
            variantId: v1.id,
            productName: 'Atelier Linen Overshirt',
            variantLabel: 'M / Olive',
            sku: 'SK-OVS-OLV-M',
            quantity: 1,
            unitPriceCents: v1.priceCents,
            totalCents: v1.priceCents,
          },
        },
        payments: {
          create: {
            tenantId: stylekart.id,
            provider: 'MOCK_PAY',
            providerPaymentId: 'pay_mock_1024',
            status: 'SUCCEEDED',
            amountCents: v1.priceCents,
            currency: 'INR',
            idempotencyKey: 'seed-pay-1024',
          },
        },
      },
    });

    await prisma.shipment.create({
      data: {
        tenantId: stylekart.id,
        orderId: ord1024.id,
        provider: 'MOCK_SHIP',
        trackingNumber: 'SHIP-SK-1024',
        carrier: 'BlueDart-Sim',
        status: 'DELAYED',
        delayReason: 'Severe monsoon congestion at Bhiwandi sorting hub',
        estimatedDeliveryAt: new Date(Date.now() + 2 * 86400000),
        events: {
          create: [
            {
              tenantId: stylekart.id,
              status: 'LABEL_CREATED',
              location: 'Bengaluru Warehouse',
              description: 'Shipment manifest generated',
              occurredAt: new Date(Date.now() - 4 * 86400000),
            },
            {
              tenantId: stylekart.id,
              status: 'IN_TRANSIT',
              location: 'Pune Linehaul Hub',
              description: 'Departed transit facility',
              occurredAt: new Date(Date.now() - 2 * 86400000),
            },
            {
              tenantId: stylekart.id,
              status: 'DELAYED',
              location: 'Bhiwandi Hub, Mumbai',
              description: 'Delayed due to heavy rainfall and hub backlog (+48h)',
              occurredAt: new Date(Date.now() - 12 * 3600000),
            },
          ],
        },
      },
    });
  }

  const existingOrd1025 = await prisma.order.findUnique({
    where: { tenantId_orderNumber: { tenantId: stylekart.id, orderNumber: 'ORD-1025' } },
  });

  if (!existingOrd1025 && createdVariants['SK-TEE-BLK-M']) {
    const v2 = createdVariants['SK-TEE-BLK-M'];
    await prisma.order.create({
      data: {
        tenantId: stylekart.id,
        orderNumber: 'ORD-1025',
        customerId: shopper.id,
        status: 'PAYMENT_FAILED',
        paymentStatus: 'FAILED',
        subtotalCents: v2.priceCents * 2,
        shippingCents: 0,
        taxCents: 0,
        totalCents: v2.priceCents * 2,
        currency: 'INR',
        idempotencyKey: 'seed-ord-1025',
        shippingAddress: {
          recipientName: 'Rahul Kapoor',
          line1: '42 Linking Road, Bandra West',
          city: 'Mumbai',
          state: 'Maharashtra',
          postalCode: '400050',
          country: 'India',
          phone: '+91-9876543210',
        },
        items: {
          create: {
            tenantId: stylekart.id,
            productId: v2.productId,
            variantId: v2.id,
            productName: 'Heavyweight Supima Tee',
            variantLabel: 'M / Obsidian Black',
            sku: 'SK-TEE-BLK-M',
            quantity: 2,
            unitPriceCents: v2.priceCents,
            totalCents: v2.priceCents * 2,
          },
        },
        payments: {
          create: {
            tenantId: stylekart.id,
            provider: 'MOCK_PAY',
            providerPaymentId: 'pay_mock_1025_fail',
            status: 'FAILED',
            amountCents: v2.priceCents * 2,
            currency: 'INR',
            failureReason: '3DS authentication timed out at issuing bank',
            idempotencyKey: 'seed-pay-1025',
          },
        },
      },
    });
  }

  await prisma.auditLog.create({
    data: {
      tenantId: stylekart.id,
      actorUserId: superAdmin.id,
      actorType: 'SYSTEM',
      action: 'DATABASE_SEEDED',
      resourceType: 'Tenant',
      resourceId: stylekart.id,
      metadata: { tenantsSeeded: ['stylekart', 'urbannest', 'glowcare'] },
    },
  });

  console.log('Seed completed successfully.');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
