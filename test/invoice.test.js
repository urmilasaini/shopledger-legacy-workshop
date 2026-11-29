const assert = require('node:assert/strict');
const test = require('node:test');
const invoice = require('../lib/invoice');
const pricing = require('../lib/pricing');

function makeOrder(items, coupon = '') {
  const { subtotal, discount, tax, total } = pricing.computeTotals(items, coupon);
  return { id: 2001, items, coupon, subtotal, discount, tax, total };
}

test('order #1002 invoice GST and total match checkout', () => {
  const order = makeOrder([
    { name: 'Rice', hsn: '1006', price: 640, qty: 1 },
    { name: 'Sunflower oil', hsn: '1512', price: 190, qty: 2 }
  ], 'SAVE10');
  order.id = 1002;
  const figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({ tax: order.tax, total: order.total }, { tax: 45.9, total: 963.9 });
  assert.deepEqual(
    { tax: figures.tax, total: figures.total },
    { tax: order.tax, total: order.total }
  );
});

test('invoice agrees with checkout for an undiscounted 18% GST item', () => {
  const order = makeOrder([
    { name: 'Tea', sku: 'TEA-1', hsn: '0902', price: 100, qty: 2 }
  ]);
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(figures.subtotal, 200);
  assert.equal(figures.discount, 0);
  assert.equal(figures.tax, 36);
  assert.equal(figures.cgst, 18);
  assert.equal(figures.sgst, 18);
  assert.equal(figures.total, 236);
  assert.equal(order.subtotal, 200);
  assert.equal(order.discount, 0);
  assert.equal(order.tax, 36);
  assert.equal(order.total, 236);
  assert.doesNotMatch(invoice.render(order), /Historical line-item GST is unavailable/);
});

test('invoice applies the checkout GST rates to a mixed 5% and 12% order', () => {
  const order = makeOrder([
    { name: 'Rice', sku: 'RICE-1', hsn: '1006', price: 100, qty: 1 },
    { name: 'Ghee', sku: 'GHEE-1', hsn: '0405', price: 200, qty: 1 }
  ]);
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(order.subtotal, 300);
  assert.equal(order.discount, 0);
  assert.equal(order.tax, 29);
  assert.equal(order.total, 329);
  assert.equal(figures.subtotal, 300);
  assert.equal(figures.discount, 0);
  assert.deepEqual(figures.rows.map(({ gstPercent, lineTax }) => [gstPercent, lineTax]), [
    [5, 5],
    [12, 24]
  ]);
  assert.equal(figures.tax, 29);
  assert.equal(figures.total, 329);

  const html = invoice.render(order);
  assert.match(html, /<td>CGST \+ SGST \(Total GST\)<\/td><td class="r">₹29\.00<\/td>/);
  assert.match(html, /<td>Invoice Total<\/td><td class="r">₹329\.00<\/td>/);
  assert.doesNotMatch(html, /Historical line-item GST is unavailable/);
});

test('invoice applies the SAVE10 cap before GST', () => {
  const order = makeOrder([
    { name: 'Tea', sku: 'TEA-1', hsn: '0902', price: 2000, qty: 1 }
  ], 'SAVE10');
  const figures = invoice.computeInvoiceFigures(order);

  assert.equal(order.subtotal, 2000);
  assert.equal(order.discount, 150);
  assert.equal(order.tax, 333);
  assert.equal(order.total, 2183);
  assert.equal(figures.subtotal, 2000);
  assert.equal(figures.discount, 150);
  assert.equal(figures.tax, 333);
  assert.equal(figures.total, 2183);
});

test('a legacy invoice prints the recorded GST and amount billed', () => {
  const order = {
    id: 1002,
    items: [
      { name: 'Rice', hsn: '1006', price: 640, qty: 1 },
      { name: 'Sunflower oil', hsn: '1512', price: 190, qty: 2 }
    ],
    coupon: 'SAVE10',
    subtotal: 1020,
    discount: 102,
    tax: 165.24,
    total: 1083.24
  };
  const { rows, ...summary } = invoice.computeInvoiceFigures(order);

  assert.deepEqual(summary, {
    subtotal: 1020,
    discount: 102,
    tax: 165.24,
    cgst: 82.62,
    sgst: 82.62,
    total: 1083.24
  });
  assert.deepEqual(rows.map(({ gstPercent, line, lineTax }) => [gstPercent, line, lineTax]), [
    [null, 640, null],
    [null, 380, null]
  ]);

  const html = invoice.render(order);
  assert.match(html, /<td>CGST \+ SGST \(Total GST\)<\/td><td class="r">[^<]*165\.24<\/td>/);
  assert.match(html, /<td>Invoice Total<\/td><td class="r">[^<]*1083\.24<\/td>/);
  assert.match(html, /Historical line-item GST is unavailable/);
  assert.equal((html.match(/<td class="r">&mdash;<\/td><td class="r">&mdash;<\/td>/g) || []).length, 2);
});

test('a stored GST mismatch is shown even when the recorded total matches checkout', () => {
  const order = {
    ...makeOrder([{ name: 'Rice', hsn: '1006', price: 1, qty: 1 }]),
    tax: 0.18
  };
  const { tax, cgst, sgst, total } = invoice.computeInvoiceFigures(order);

  assert.deepEqual({ tax, cgst, sgst, total }, { tax: 0.18, cgst: 0.09, sgst: 0.09, total: 1.05 });
  assert.match(invoice.render(order), /Historical line-item GST is unavailable/);
});

test('CURRENT BEHAVIOUR: rounded line discounts can add up to more than the coupon discount', () => {
  const items = [
    { name: 'Tea', hsn: '0902', price: 0.1, qty: 1 },
    { name: 'Coffee', hsn: '0901', price: 0.1, qty: 1 }
  ];
  const order = makeOrder(items, 'WELCOME');
  const checkout = pricing.computeTotals(items, order.coupon);
  const figures = invoice.computeInvoiceFigures(order);

  assert.deepEqual(checkout.lines.map(({ discount, taxable, tax, net }) => [
    discount, taxable, tax, net
  ]), [
    [0.01, 0.09, 0.02, 0.11],
    [0.01, 0.09, 0.02, 0.11]
  ]);
  assert.deepEqual(
    { discount: checkout.discount, taxable: checkout.taxable, tax: checkout.tax, total: checkout.total },
    { discount: 0.01, taxable: 0.19, tax: 0.04, total: 0.23 }
  );
  assert.deepEqual(figures.rows.map(({ lineTax }) => lineTax), [0.02, 0.02]);
  assert.deepEqual(
    { discount: figures.discount, tax: figures.tax, total: figures.total },
    { discount: 0.01, tax: 0.04, total: 0.23 }
  );
});
