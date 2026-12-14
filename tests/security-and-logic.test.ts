import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/server/app.ts';
import { createDatabase } from '../src/server/db.ts';

async function api(baseUrl: string, pathUrl: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const res = await fetch(`${baseUrl}${pathUrl}`, {
    method: opts.method ?? 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const db = createDatabase(dbPath);
  const app = createApp(db);

  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  const prevAppUrl = process.env.APP_URL;
  const prevAllowedOrigins = process.env.ALLOWED_ORIGINS;
  delete process.env.APP_URL;

  try {
    console.log('1. Testing owner registration, email verification, and unique business slug generation...');
    const regA = await api(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Jean Owner', email: 'jean@shop.rw', phone: '+250788111111', password: 'password123' },
    });
    assert.equal(regA.status, 201);
    const tokenA = regA.data.token;
    const verA = await api(baseUrl, '/api/auth/verify-email', {
      method: 'POST',
      body: { token: regA.data.verificationToken },
    });
    assert.equal(verA.status, 200);

    const bizA1 = await api(baseUrl, '/api/businesses', {
      method: 'POST',
      token: tokenA,
      body: { name: 'Jean Shop', businessType: 'Supermarket', phone: '+250788111111', includeStarterCatalog: false },
    });
    assert.equal(bizA1.status, 201);
    assert.equal(bizA1.data.business.slug, 'jean-shop');
    assert.equal(bizA1.data.business.business_url, `${baseUrl}/b/jean-shop`);

    // Duplicate slug prevention
    const bizA2 = await api(baseUrl, '/api/businesses', {
      method: 'POST',
      token: tokenA,
      body: { name: 'Jean Shop', businessType: 'Retail Shop', phone: '+250788111111', includeStarterCatalog: false },
    });
    assert.equal(bizA2.status, 201);
    assert.equal(bizA2.data.business.slug, 'jean-shop-2');

    // Register Business B owner
    const regB = await api(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Marie Owner', email: 'marie@kigali.rw', phone: '+250788222222', password: 'password123' },
    });
    assert.equal(regB.status, 201);
    const tokenB = regB.data.token;
    await api(baseUrl, '/api/auth/verify-email', { method: 'POST', body: { token: regB.data.verificationToken } });

    const bizB = await api(baseUrl, '/api/businesses', {
      method: 'POST',
      token: tokenB,
      body: { name: 'Kigali Supermarket', businessType: 'Supermarket', phone: '+250788222222', includeStarterCatalog: false },
    });
    assert.equal(bizB.status, 201);
    assert.equal(bizB.data.business.slug, 'kigali-supermarket');

    console.log('2. Testing multi-business tenant isolation (Business A vs Business B)...');
    const unitsB = await api(baseUrl, '/api/businesses/kigali-supermarket/units', { token: tokenB });
    const packetUnitB = unitsB.data.units.find((u: any) => u.name === 'Packet');
    const prodB = await api(baseUrl, '/api/businesses/kigali-supermarket/products', {
      method: 'POST',
      token: tokenB,
      body: { name: 'Secret Product B', sku: 'B-001', baseUnitId: packetUnitB.id, sellingPrice: 1000, purchasePrice: 600 },
    });
    assert.equal(prodB.status, 201);

    // Business A cannot read, edit, or delete Business B data
    const crossRead = await api(baseUrl, '/api/businesses/kigali-supermarket/products', { token: tokenA });
    assert.equal(crossRead.status, 403);
    const crossEdit = await api(baseUrl, `/api/businesses/kigali-supermarket/products/${prodB.data.product.id}`, {
      method: 'PUT',
      token: tokenA,
      body: { sellingPrice: 1 },
    });
    assert.equal(crossEdit.status, 403);
    const crossDelete = await api(baseUrl, `/api/businesses/kigali-supermarket/products/${prodB.data.product.id}`, {
      method: 'DELETE',
      token: tokenA,
    });
    assert.equal(crossDelete.status, 403);

    console.log('3. Testing employee invitations, Cashier permissions, and privilege escalation protection...');
    const rolesA = await api(baseUrl, '/api/businesses/jean-shop/roles', { token: tokenA });
    const cashierRole = rolesA.data.roles.find((r: any) => r.code === 'CASHIER');
    const inv = await api(baseUrl, '/api/businesses/jean-shop/employees/invite', {
      method: 'POST',
      token: tokenA,
      body: { email: 'cashier@shop.rw', roleId: cashierRole.id },
    });
    assert.equal(inv.status, 201);

    const regCashier = await api(baseUrl, '/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Alice Cashier', email: 'cashier@shop.rw', phone: '+250788333333', password: 'password123' },
    });
    const tokenCashier = regCashier.data.token;
    const accept = await api(baseUrl, `/api/auth/invitations/${inv.data.invitation.token}/accept`, {
      method: 'POST',
      token: tokenCashier,
    });
    assert.equal(accept.status, 200);

    // Cashier cannot update business settings or promote self
    const cashierSettings = await api(baseUrl, '/api/businesses/jean-shop/settings', {
      method: 'PUT',
      token: tokenCashier,
      body: { name: 'Hacked Name' },
    });
    assert.equal(cashierSettings.status, 403);

    const ownerRole = rolesA.data.roles.find((r: any) => r.code === 'OWNER');
    const cashierEscalate = await api(baseUrl, '/api/businesses/jean-shop/employees/fake-id', {
      method: 'PUT',
      token: tokenCashier,
      body: { roleId: ownerRole.id },
    });
    assert.equal(cashierEscalate.status, 403);

    // Unassigned cashier cannot access Business B
    const cashierBizB = await api(baseUrl, '/api/businesses/kigali-supermarket/context', { token: tokenCashier });
    assert.equal(cashierBizB.status, 403);

    console.log('4. Testing independent batches, FEFO allocation, expired stock blocking, and unit conversions...');
    const unitsA = await api(baseUrl, '/api/businesses/jean-shop/units', { token: tokenA });
    const litreUnit = unitsA.data.units.find((u: any) => u.name === 'Litre');
    const packetUnit = unitsA.data.units.find((u: any) => u.name === 'Packet');
    const cartonUnit = unitsA.data.units.find((u: any) => u.name === 'Carton');

    const milkRes = await api(baseUrl, '/api/businesses/jean-shop/products', {
      method: 'POST',
      token: tokenA,
      body: {
        name: 'Milk 5L',
        sku: 'MLK-5L',
        baseUnitId: litreUnit.id,
        purchasePrice: 4000,
        sellingPrice: 5500,
        trackExpiration: true,
      },
    });
    const milkId = milkRes.data.product.id;

    const isoOffsetDays = (days: number) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    // Two separate non-expired batches + one expired batch
    await api(baseUrl, '/api/businesses/jean-shop/batches', {
      method: 'POST',
      token: tokenA,
      body: { productId: milkId, quantity: 10, batchNumber: 'B-EARLIER', dateReceived: isoOffsetDays(-2), expirationDate: isoOffsetDays(10), purchasePrice: 4000 },
    });
    await api(baseUrl, '/api/businesses/jean-shop/batches', {
      method: 'POST',
      token: tokenA,
      body: { productId: milkId, quantity: 15, batchNumber: 'B-LATER', dateReceived: isoOffsetDays(-1), expirationDate: isoOffsetDays(45), purchasePrice: 4200 },
    });
    await api(baseUrl, '/api/businesses/jean-shop/batches', {
      method: 'POST',
      token: tokenA,
      body: { productId: milkId, quantity: 5, batchNumber: 'B-EXPIRED', dateReceived: isoOffsetDays(-365), expirationDate: isoOffsetDays(-30), purchasePrice: 3500 },
    });

    // Sell 12 units of Milk -> must take 10 from B-EARLIER and 2 from B-LATER, ignoring B-EXPIRED
    const sale1 = await api(baseUrl, '/api/businesses/jean-shop/sales', {
      method: 'POST',
      token: tokenCashier,
      body: {
        idempotencyKey: 'key-fefo-1',
        items: [{ productId: milkId, quantity: 12, unitId: litreUnit.id }],
        payments: [{ method: 'Cash', amount: 66000 }],
      },
    });
    assert.equal(sale1.status, 201);
    assert.equal(sale1.data.sale.total, 66000);
    // Actual COGS = 10 * 4000 + 2 * 4200 = 48400
    assert.equal(sale1.data.sale.cogs_total, 48400);

    // Retry with same idempotencyKey -> deduplicated, no extra stock deducted
    const sale1Retry = await api(baseUrl, '/api/businesses/jean-shop/sales', {
      method: 'POST',
      token: tokenCashier,
      body: {
        idempotencyKey: 'key-fefo-1',
        items: [{ productId: milkId, quantity: 12, unitId: litreUnit.id }],
        payments: [{ method: 'Cash', amount: 66000 }],
      },
    });
    assert.equal(sale1Retry.data.deduplicated, true);

    const batchesAfter = await api(baseUrl, '/api/businesses/jean-shop/batches', { token: tokenA });
    const earlierBatch = batchesAfter.data.batches.find((b: any) => b.batch_number === 'B-EARLIER');
    const laterBatch = batchesAfter.data.batches.find((b: any) => b.batch_number === 'B-LATER');
    assert.equal(earlierBatch.remaining_quantity, 0);
    assert.equal(laterBatch.remaining_quantity, 13);

    // Attempt to sell remaining 13 + 1 from expired batch (14) -> MUST fail because expired batch cannot be sold
    const sellExpired = await api(baseUrl, '/api/businesses/jean-shop/sales', {
      method: 'POST',
      token: tokenCashier,
      body: {
        idempotencyKey: 'key-expired-block',
        items: [{ productId: milkId, quantity: 14, unitId: litreUnit.id }],
        payments: [{ method: 'Cash', amount: 77000 }],
      },
    });
    assert.equal(sellExpired.status, 400);

    // Unit Conversion: 1 Carton = 12 Packets; sell 2 Cartons -> deducts 24 Packets
    const biscuitRes = await api(baseUrl, '/api/businesses/jean-shop/products', {
      method: 'POST',
      token: tokenA,
      body: {
        name: 'Biscuits',
        sku: 'BSC-01',
        baseUnitId: packetUnit.id,
        purchasePrice: 200,
        sellingPrice: 300,
        openingQuantity: 30,
      },
    });
    const bscId = biscuitRes.data.product.id;
    const saleCarton = await api(baseUrl, '/api/businesses/jean-shop/sales', {
      method: 'POST',
      token: tokenCashier,
      body: {
        idempotencyKey: 'key-carton-2',
        items: [{ productId: bscId, quantity: 2, unitId: cartonUnit.id }],
        payments: [{ method: 'Mobile Money', amount: 7200 }],
      },
    });
    assert.equal(saleCarton.status, 201);
    assert.equal(saleCarton.data.items[0].base_quantity, 24);

    const prodListAfter = await api(baseUrl, '/api/businesses/jean-shop/products?search=BSC-01', { token: tokenA });
    assert.equal(prodListAfter.data.products[0].total_stock, 6);

    console.log('5. Testing restaurant recipe ingredient deduction and financial P&L calculations...');
    const menuRes = await api(baseUrl, '/api/businesses/jean-shop/restaurant/menu', {
      method: 'POST',
      token: tokenA,
      body: {
        name: 'Milkshake Special',
        categoryType: 'drink',
        price: 3000,
        ingredients: [{ productId: milkId, quantity: 1 }],
      },
    });
    assert.equal(menuRes.status, 201);

    const kot = await api(baseUrl, '/api/businesses/jean-shop/restaurant/orders', {
      method: 'POST',
      token: tokenCashier,
      body: {
        orderType: 'takeaway',
        items: [{ menuItemId: menuRes.data.menuItem.id, quantity: 2 }],
      },
    });
    assert.equal(kot.status, 201);

    const batchesPostKot = await api(baseUrl, '/api/businesses/jean-shop/batches', { token: tokenA });
    const laterBatchPostKot = batchesPostKot.data.batches.find((b: any) => b.batch_number === 'B-LATER');
    assert.equal(laterBatchPostKot.remaining_quantity, 11); // 13 - 2 = 11

    // Register expense and check P&L
    await api(baseUrl, '/api/businesses/jean-shop/expenses', {
      method: 'POST',
      token: tokenA,
      body: { category: 'Rent', amount: 5000, paymentMethod: 'Cash' },
    });

    const dash = await api(baseUrl, '/api/businesses/jean-shop/dashboard', { token: tokenA });
    assert.equal(dash.status, 200);
    // Revenue = 66000 + 7200 = 73200; COGS = 48400 + (24 * 200 = 4800) = 53200; Gross = 20000; Expenses = 5000; Net = 15000
    assert.equal(dash.data.metrics.revenue, 73200);
    assert.equal(dash.data.metrics.cogs, 53200);
    assert.equal(dash.data.metrics.grossProfit, 20000);
    assert.equal(dash.data.metrics.netProfit, 15000);

    console.log('6. Testing Cashier restricted permissions & cross-tenant isolation...');
    const cashierRefundAttempt = await api(baseUrl, `/api/businesses/jean-shop/sales/${sale1.data.sale.id}/refunds`, {
      method: 'POST',
      token: tokenCashier,
      body: { refundType: 'full', reason: 'Unauthorized attempt', items: [{ productId: milkId, quantity: 1, condition: 'resellable', refundAmount: 1000 }] },
    });
    assert.equal(cashierRefundAttempt.status, 403);

    const cashierReports = await api(baseUrl, '/api/businesses/jean-shop/reports', { token: tokenCashier });
    assert.equal(cashierReports.status, 403);

    const cashierDash = await api(baseUrl, '/api/businesses/jean-shop/dashboard', { token: tokenCashier });
    assert.equal(cashierDash.status, 200);
    assert.equal(cashierDash.data.hasFinancialAccess, false);
    assert.equal(cashierDash.data.metrics.grossProfit, null);
    assert.equal(cashierDash.data.metrics.ownerCapital, null);

    const cashierCapitalRead = await api(baseUrl, '/api/businesses/jean-shop/capital', { token: tokenCashier });
    assert.equal(cashierCapitalRead.status, 403);
    const cashierCapitalWrite = await api(baseUrl, '/api/businesses/jean-shop/capital', {
      method: 'POST',
      token: tokenCashier,
      body: { entryType: 'CONTRIBUTION', amount: 1000 },
    });
    assert.equal(cashierCapitalWrite.status, 403);

    const crossSalesRead = await api(baseUrl, '/api/businesses/jean-shop/sales', { token: tokenB });
    assert.equal(crossSalesRead.status, 403);

    console.log('7. Testing Avocado stock, COGS, profit, cash balance, and separate Owner Capital accounting...');
    const bizC = await api(baseUrl, '/api/businesses', {
      method: 'POST',
      token: tokenB,
      body: { name: 'Avocado Mart', businessType: 'Grocery Shop', phone: '+250788222222', includeStarterCatalog: false },
    });
    assert.equal(bizC.status, 201);
    const unitsC = await api(baseUrl, '/api/businesses/avocado-mart/units', { token: tokenB });
    const pieceUnitC = unitsC.data.units.find((u: any) => u.symbol === 'pcs') || unitsC.data.units[0];

    const avocadoProd = await api(baseUrl, '/api/businesses/avocado-mart/products', {
      method: 'POST',
      token: tokenB,
      body: {
        name: 'Avocados',
        sku: 'AVO-100',
        baseUnitId: pieceUnitC.id,
        purchasePrice: 100,
        sellingPrice: 200,
        openingQuantity: 100,
        trackExpiration: true,
      },
    });
    assert.equal(avocadoProd.status, 201);
    const avocadoId = avocadoProd.data.product.id;

    // Owner records 50,000 RWF capital contribution separately from sales
    const capRes = await api(baseUrl, '/api/businesses/avocado-mart/capital', {
      method: 'POST',
      token: tokenB,
      body: { entryType: 'CONTRIBUTION', amount: 50000, paymentMethod: 'Mobile Money', note: 'Opening owner capital' },
    });
    assert.equal(capRes.status, 201);
    assert.equal(capRes.data.summary.ownerCapital, 50000);
    assert.equal(capRes.data.summary.availableCashBalance, 50000);

    // Sell 10 avocados @ 200 RWF with 5,000 Cash received (3,000 change returned)
    const avoSale = await api(baseUrl, '/api/businesses/avocado-mart/sales', {
      method: 'POST',
      token: tokenB,
      body: {
        idempotencyKey: 'avo-sale-1',
        items: [{ productId: avocadoId, quantity: 10, unitId: pieceUnitC.id }],
        payments: [{ method: 'Cash', amount: 5000 }],
      },
    });
    assert.equal(avoSale.status, 201);
    assert.equal(avoSale.data.sale.total, 2000);
    assert.equal(avoSale.data.sale.paid_amount, 5000);
    assert.equal(avoSale.data.sale.change_amount, 3000);
    assert.equal(avoSale.data.sale.cogs_total, 1000);

    const avoList = await api(baseUrl, '/api/businesses/avocado-mart/products?search=AVO-100', { token: tokenB });
    assert.equal(avoList.data.products[0].sellable_stock, 90);
    assert.equal(avoList.data.products[0].total_stock, 90);

    const dashC = await api(baseUrl, '/api/businesses/avocado-mart/dashboard', { token: tokenB });
    assert.equal(dashC.status, 200);
    assert.equal(dashC.data.metrics.todaySales, 2000);
    assert.equal(dashC.data.metrics.monthlySales, 2000);
    assert.equal(dashC.data.metrics.revenue, 2000);
    assert.equal(dashC.data.metrics.cogs, 1000);
    assert.equal(dashC.data.metrics.grossProfit, 1000);
    assert.equal(dashC.data.metrics.netProfit, 1000);
    assert.equal(dashC.data.metrics.totalStockQuantity, 90);
    assert.equal(dashC.data.metrics.totalInventoryValue, 9000);
    assert.equal(dashC.data.metrics.availableCashBalance, 52000);
    assert.equal(dashC.data.metrics.paymentBalances.Cash, 2000);
    assert.equal(dashC.data.metrics.paymentBalances['Mobile Money'], 50000);
    assert.equal(dashC.data.metrics.ownerCapital, 50000);
    assert.equal(dashC.data.metrics.retainedEarnings, 1000);
    assert.equal(dashC.data.metrics.totalEquity, 51000);

    console.log('8. Testing insufficient stock blocking, sales search, and immutable refund reversal...');
    const overSell = await api(baseUrl, '/api/businesses/avocado-mart/sales', {
      method: 'POST',
      token: tokenB,
      body: {
        idempotencyKey: 'avo-oversell',
        items: [{ productId: avocadoId, quantity: 95, unitId: pieceUnitC.id }],
        payments: [{ method: 'Cash', amount: 19000 }],
      },
    });
    assert.equal(overSell.status, 400);

    const historySearchRes = await api(baseUrl, '/api/businesses/avocado-mart/sales?search=Avocados', { token: tokenB });
    assert.equal(historySearchRes.status, 200);
    assert.equal(historySearchRes.data.sales.length, 1);

    const refundAvo = await api(baseUrl, `/api/businesses/avocado-mart/sales/${avoSale.data.sale.id}/refunds`, {
      method: 'POST',
      token: tokenB,
      body: {
        refundType: 'full',
        reason: 'Customer returned avocados',
        items: [{ productId: avocadoId, quantity: 10, condition: 'resellable', refundAmount: 2000 }],
      },
    });
    assert.equal(refundAvo.status, 201);

    // Double refund rejected
    const refundDouble = await api(baseUrl, `/api/businesses/avocado-mart/sales/${avoSale.data.sale.id}/refunds`, {
      method: 'POST',
      token: tokenB,
      body: {
        refundType: 'full',
        reason: 'Duplicate refund',
        items: [{ productId: avocadoId, quantity: 10, condition: 'resellable', refundAmount: 2000 }],
      },
    });
    assert.equal(refundDouble.status, 409);

    const dashPostRefund = await api(baseUrl, '/api/businesses/avocado-mart/dashboard', { token: tokenB });
    assert.equal(dashPostRefund.data.metrics.revenue, 0);
    assert.equal(dashPostRefund.data.metrics.grossProfit, 0);
    assert.equal(dashPostRefund.data.metrics.totalStockQuantity, 100);
    assert.equal(dashPostRefund.data.metrics.totalInventoryValue, 10000);
    assert.equal(dashPostRefund.data.metrics.availableCashBalance, 50000);
    assert.equal(dashPostRefund.data.metrics.ownerCapital, 50000);

    console.log('9. Testing official SMART BUSINESS SUPPORT endpoints and ticket isolation...');
    const supportInfoRes = await api(baseUrl, '/api/support/info');
    assert.equal(supportInfoRes.status, 200);
    assert.equal(supportInfoRes.data.support.email, 'smartbusinessgobal@gmail.com');
    assert.equal(supportInfoRes.data.support.phone, '0791790128');

    const createTicketA = await api(baseUrl, '/api/support/tickets', {
      method: 'POST',
      token: tokenA,
      body: {
        businessSlug: 'jean-shop',
        subject: 'Printer setup',
        description: 'Need help configuring thermal receipt printer',
      },
    });
    assert.equal(createTicketA.status, 201);
    assert.ok(String(createTicketA.data.ticket.ticket_number).startsWith('SBT-'));

    const ticketsA = await api(baseUrl, '/api/support/tickets?businessSlug=jean-shop', { token: tokenA });
    assert.equal(ticketsA.status, 200);
    assert.equal(ticketsA.data.tickets.length, 1);

    const crossTicketRead = await api(baseUrl, '/api/support/tickets?businessSlug=jean-shop', { token: tokenB });
    assert.equal(crossTicketRead.status, 403);
    const ticketsB = await api(baseUrl, '/api/support/tickets', { token: tokenB });
    assert.equal(ticketsB.data.tickets.length, 0);

    console.log('10. Testing Express hosting CORS, register, login, /me, password recovery, and JSON 404 handling...');
    process.env.ALLOWED_ORIGINS = 'https://app.example.com';

    const fetchWithOrigin = async (
      apiPath: string,
      opts: { method?: string; token?: string; body?: unknown; origin?: string } = {}
    ) => {
      const res = await fetch(`${baseUrl}${apiPath}`, {
        method: opts.method ?? 'GET',
        headers: {
          'X-Requested-With': 'SmartBusinessApp',
          ...(opts.origin ? { Origin: opts.origin } : {}),
          ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      return {
        status: res.status,
        allowOrigin: res.headers.get('access-control-allow-origin'),
        contentType: res.headers.get('content-type') || '',
        data,
      };
    };

    const healthAllowed = await fetchWithOrigin('/api/health', {
      origin: 'https://app.example.com',
    });
    assert.equal(healthAllowed.status, 200);
    assert.equal(healthAllowed.data.ok, true);
    assert.equal(healthAllowed.allowOrigin, 'https://app.example.com');

    // Unrecognized origin must not receive CORS allow header
    const healthBlocked = await fetchWithOrigin('/api/health', {
      origin: 'https://evil.example.com',
    });
    assert.equal(healthBlocked.allowOrigin, null);

    // Registration, verification, login, /me
    const hostReg = await fetchWithOrigin('/api/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Hosted Test User',
        email: 'hosted-user@business.rw',
        phone: '+250788444444',
        password: 'initialPassword1',
      },
    });
    assert.equal(hostReg.status, 201);
    assert.ok(hostReg.data.token);

    const hostVerify = await fetchWithOrigin('/api/auth/verify-email', {
      method: 'POST',
      body: { token: hostReg.data.verificationToken },
    });
    assert.equal(hostVerify.status, 200);
    assert.equal(hostVerify.data.verified, true);

    const hostLogin = await fetchWithOrigin('/api/auth/login', {
      method: 'POST',
      body: { email: 'hosted-user@business.rw', password: 'initialPassword1' },
    });
    assert.equal(hostLogin.status, 200);
    assert.ok(hostLogin.data.token);

    const hostMe = await fetchWithOrigin('/api/auth/me', {
      token: hostLogin.data.token,
    });
    assert.equal(hostMe.status, 200);
    assert.equal(hostMe.data.user.email, 'hosted-user@business.rw');
    assert.equal(hostMe.data.user.emailVerified, true);

    // Password recovery flow
    const hostForgot = await fetchWithOrigin('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: 'hosted-user@business.rw' },
    });
    assert.equal(hostForgot.status, 200);
    assert.ok(hostForgot.data.resetToken);

    const hostReset = await fetchWithOrigin('/api/auth/reset-password', {
      method: 'POST',
      body: { token: hostForgot.data.resetToken, newPassword: 'updatedPassword2' },
    });
    assert.equal(hostReset.status, 200);
    assert.equal(hostReset.data.reset, true);

    const hostLoginUpdated = await fetchWithOrigin('/api/auth/login', {
      method: 'POST',
      body: { email: 'hosted-user@business.rw', password: 'updatedPassword2' },
    });
    assert.equal(hostLoginUpdated.status, 200);

    // Unmatched API route returns JSON 404 (not HTML)
    const missingApi = await fetchWithOrigin('/api/non-existent-route');
    assert.equal(missingApi.status, 404);
    assert.ok(missingApi.contentType.includes('application/json'));
    assert.equal(missingApi.data.error, 'API endpoint not found');

    console.log('ALL SECURITY, TENANT ISOLATION, FEFO, CAPITAL, SALES, SUPPORT & ACCOUNTING TESTS PASSED!');
  } finally {
    if (prevAppUrl === undefined) {
      delete process.env.APP_URL;
    } else {
      process.env.APP_URL = prevAppUrl;
    }
    if (prevAllowedOrigins === undefined) {
      delete process.env.ALLOWED_ORIGINS;
    } else {
      process.env.ALLOWED_ORIGINS = prevAllowedOrigins;
    }
    server.close();
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
